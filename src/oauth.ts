import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { AuthInfo } from "@modelcontextprotocol/server";
import type { OAuthConfig } from "./config.js";

/**
 * Sign-in through any OAuth 2.1 / OpenID Connect provider (Pocket-ID,
 * Authentik, Keycloak, Zitadel, Auth0…). This server never sees a password
 * or runs a sign-in page: the client sends the person to the provider, gets
 * an access token for this server, and presents it on every request. All this
 * does is check that token: one signature check against the provider's
 * published keys, then the claims.
 *
 * What makes a token good, in order:
 *   - signed by the provider (its JWKS), with an asymmetric algorithm
 *   - `iss` is the provider, `exp` not passed
 *   - `aud` names this server (RFC 8707). This is the load-bearing check: an
 *     ID token, or an access token issued to any other app on the same
 *     provider, carries a different audience and is refused.
 *   - every configured scope is present
 *   - the client and the person are on the allowlists, when set
 */

const ALGORITHMS = ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512", "EdDSA"];

export type Refusal = { status: 401 | 403; error: "invalid_token" | "insufficient_scope"; reason: string };

/** The provider's published signing keys, found through its discovery document. */
export function providerKeys(issuer: string, fetchImpl: typeof fetch = fetch): JWTVerifyGetKey {
  let keys: Promise<JWTVerifyGetKey> | undefined;
  const load = async (): Promise<JWTVerifyGetKey> => {
    const base = issuer.replace(/\/+$/, "");
    // OpenID Connect discovery first, then plain OAuth server metadata (RFC 8414).
    for (const path of ["/.well-known/openid-configuration", "/.well-known/oauth-authorization-server"]) {
      const res = await fetchImpl(`${base}${path}`).catch(() => undefined);
      if (!res?.ok) continue;
      const doc = (await res.json()) as { issuer?: string; jwks_uri?: string };
      if (doc.issuer !== issuer) {
        throw new Error(`The provider says its issuer is "${doc.issuer}", not "${issuer}". Set PLUNK_MCP_OAUTH_ISSUER to exactly that.`);
      }
      if (!doc.jwks_uri) throw new Error(`The provider's ${path} names no jwks_uri.`);
      return createRemoteJWKSet(new URL(doc.jwks_uri), { cooldownDuration: 30_000, cacheMaxAge: 10 * 60_000 });
    }
    throw new Error(`Could not read discovery metadata from ${base}.`);
  };
  return async (header, token) => {
    // A failed discovery is retried on the next request rather than cached.
    keys ??= load().catch((err) => {
      keys = undefined;
      throw err;
    });
    return (await keys)(header, token);
  };
}

/** `scope` is RFC 6749's space-separated string; some providers send `scp` as an array beside or instead of it. */
function scopesOf(claims: Record<string, unknown>): string[] {
  const found = new Set<string>();
  if (Array.isArray(claims.scp)) for (const s of claims.scp) if (typeof s === "string") found.add(s);
  if (typeof claims.scp === "string") for (const s of claims.scp.split(/\s+/)) if (s) found.add(s);
  if (typeof claims.scope === "string") for (const s of claims.scope.split(/\s+/)) if (s) found.add(s);
  return [...found];
}

/** `client_id` (RFC 9068) or `azp`, the two places providers put the client. */
const clientOf = (claims: Record<string, unknown>) =>
  typeof claims.client_id === "string" ? claims.client_id : typeof claims.azp === "string" ? claims.azp : "";

export async function verifyAccessToken(
  token: string,
  cfg: OAuthConfig,
  keys: JWTVerifyGetKey,
): Promise<AuthInfo | Refusal> {
  let claims: Record<string, unknown>;
  try {
    ({ payload: claims } = await jwtVerify(token, keys, {
      issuer: cfg.issuer,
      audience: cfg.audience,
      algorithms: ALGORITHMS,
      requiredClaims: ["exp", "sub"],
      clockTolerance: 60,
    }));
  } catch (err) {
    return { status: 401, error: "invalid_token", reason: err instanceof Error ? err.message : String(err) };
  }

  const clientId = clientOf(claims);
  if (cfg.clients.length > 0 && !cfg.clients.includes(clientId)) {
    return { status: 401, error: "invalid_token", reason: `client ${clientId || "(none)"} is not allowed` };
  }
  const sub = String(claims.sub);
  if (!cfg.anyUser && !cfg.subjects.includes(sub)) {
    return { status: 401, error: "invalid_token", reason: `user ${sub} is not allowed` };
  }
  const scopes = scopesOf(claims);
  const missing = cfg.scopes.filter((s) => !scopes.includes(s));
  if (missing.length > 0) {
    // 403 rather than 401: the client asks for the missing scope instead of a whole new sign-in.
    return { status: 403, error: "insufficient_scope", reason: `token lacks ${missing.join(" ")}` };
  }

  return {
    token,
    // Bound into every confirmation, so one client's approval cannot be used by another.
    clientId: `${clientId}#${sub}`,
    scopes,
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    resource: new URL(cfg.resource),
    extra: { sub, client: clientId },
  };
}

/**
 * Where a client learns how to sign in (RFC 9728). The path follows the
 * resource's own path, so a server at /mcp publishes at
 * /.well-known/oauth-protected-resource/mcp. Clients that only try the bare
 * well-known path are answered there too.
 */
export function metadataPaths(cfg: OAuthConfig): string[] {
  const path = new URL(cfg.resource).pathname.replace(/\/+$/, "");
  return path ? [`/.well-known/oauth-protected-resource${path}`, "/.well-known/oauth-protected-resource"] : ["/.well-known/oauth-protected-resource"];
}

export function metadataUrl(cfg: OAuthConfig): string {
  return new URL(metadataPaths(cfg)[0], cfg.resource).toString();
}

export function protectedResourceMetadata(cfg: OAuthConfig) {
  return {
    resource: cfg.resource,
    authorization_servers: [cfg.issuer],
    bearer_methods_supported: ["header"],
    ...(cfg.scopes.length > 0 ? { scopes_supported: cfg.scopes } : {}),
    resource_name: "Plunk",
  };
}

/**
 * The 401/403 challenge (RFC 6750 + RFC 9728). Only fixed ASCII text goes in
 * the header; why a token failed goes to the log, never to the client.
 */
export function challenge(cfg: OAuthConfig, error?: Refusal["error"]): string {
  // No error code when no token was sent at all (RFC 6750 §3.1): that is a first contact, not a failure.
  const words =
    error === "insufficient_scope"
      ? "The token does not carry the permission this needs."
      : "Sign in to use this server.";
  return [
    ...(error ? [`Bearer error="${error}"`, `error_description="${words}"`] : ["Bearer"]),
    `resource_metadata="${metadataUrl(cfg)}"`,
    ...(cfg.scopes.length > 0 ? [`scope="${cfg.scopes.join(" ")}"`] : []),
  ]
    .join(", ")
    .replace(/^Bearer, /, "Bearer ");
}
