import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SignJWT, exportJWK, generateKeyPair, type CryptoKey } from "jose";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { expectStartupFailure } from "./helpers/session.js";

/**
 * The sign-in gate against a stand-in identity provider: a local server that
 * publishes discovery metadata and a JWKS, with tokens signed here. The real
 * binary checks them exactly as it would Pocket-ID's or Keycloak's.
 */
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");

let provider: Server;
let issuer = "";
let key: CryptoKey;
let strangerKey: CryptoKey;
// The public URL tokens are issued for. Only its path has to match where the
// server listens, so each test can take a fresh port: a reused port let a
// kept-alive connection reach the previous test's server.
const PUBLIC = "http://127.0.0.1:39999";
const RESOURCE = `${PUBLIC}/mcp`;
const ME = "user-dennis";

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  ({ privateKey: strangerKey } = await generateKeyPair("RS256"));
  const publicKey = pair.publicKey;
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  provider = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/.well-known/openid-configuration") {
      res.end(JSON.stringify({ issuer, jwks_uri: `${issuer}/jwks.json` }));
    } else if (req.url === "/jwks.json") {
      res.end(JSON.stringify({ keys: [jwk] }));
    } else {
      res.statusCode = 404;
      res.end("{}");
    }
  });
  await new Promise<void>((r) => provider.listen(0, "127.0.0.1", () => r()));
  issuer = `http://127.0.0.1:${(provider.address() as any).port}`;
});

afterAll(() => provider?.close());

let running: ChildProcess[] = [];
afterEach(() => {
  for (const p of running) p.kill();
  running = [];
});

async function start(env: Record<string, string> = {}): Promise<string> {
  const proc = spawn("node", [ENTRY, "--http"], {
    env: {
      ...process.env,
      PLUNK_API_KEY: "sk_test",
      PLUNK_API_URL: "http://127.0.0.1:9",
      PLUNK_MCP_PORT: "0",
      PLUNK_MCP_OAUTH_ISSUER: issuer,
      PLUNK_MCP_RESOURCE_URL: RESOURCE,
      PLUNK_MCP_OAUTH_SUBJECTS: ME,
      ...env,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  running.push(proc);
  return await new Promise((resolve, reject) => {
    let err = "";
    const timer = setTimeout(() => reject(new Error(`no listening line: ${err}`)), 5000);
    proc.stderr!.on("data", (d) => {
      err += d;
      const m = /listening on (http:\/\/\S+)/.exec(err);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });
}

type Claims = { sub?: string; aud?: string; scope?: string; client_id?: string; iss?: string; exp?: number };

async function token(claims: Claims = {}, signer: CryptoKey = key): Promise<string> {
  const { exp, iss, ...rest } = claims;
  const jwt = new SignJWT({ sub: ME, aud: RESOURCE, client_id: "https://claude.ai/oauth/client.json", scope: "openid plunk", ...rest })
    .setProtectedHeader({ alg: "RS256", kid: "k1", typ: "at+jwt" })
    .setIssuer(iss ?? issuer)
    .setIssuedAt();
  jwt.setExpirationTime(exp ?? "5m");
  return jwt.sign(signer);
}

async function listTools(url: string, bearer?: string) {
  return fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
}

describe("OAuth sign-in gate", () => {
  it("publishes where to sign in, at both well-known paths", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_SCOPES: "plunk" });
    for (const p of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
      const res = await fetch(new URL(p, url));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [issuer],
        scopes_supported: ["plunk"],
      });
    }
  });

  it("answers a request with no token with a challenge pointing at that metadata", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_SCOPES: "plunk" });
    const res = await listTools(url);
    expect(res.status).toBe(401);
    const header = res.headers.get("www-authenticate") ?? "";
    expect(header).toContain(`resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`);
    expect(header).toContain('scope="plunk"');
    expect(header).not.toContain("error=");
  });

  it("lets a good token through", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_SCOPES: "plunk" });
    const res = await listTools(url, await token());
    expect(res.status).toBe(200);
  });

  it("refuses a token issued for another app", async () => {
    const url = await start();
    const res = await listTools(url, await token({ aud: "some-other-client" }));
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("refuses a token signed by anyone else", async () => {
    const url = await start();
    expect((await listTools(url, await token({}, strangerKey))).status).toBe(401);
  });

  it("refuses a token from another issuer", async () => {
    const url = await start();
    expect((await listTools(url, await token({ iss: "https://elsewhere.example" }))).status).toBe(401);
  });

  it("refuses an expired token", async () => {
    const url = await start();
    const past = Math.floor(Date.now() / 1000) - 3600;
    expect((await listTools(url, await token({ exp: past }))).status).toBe(401);
  });

  it("refuses a person who is not on the list", async () => {
    const url = await start();
    expect((await listTools(url, await token({ sub: "someone-else" }))).status).toBe(401);
  });

  it("lets anyone the provider signs in, when told to", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_SUBJECTS: "", PLUNK_MCP_OAUTH_ANY_USER: "true" });
    expect((await listTools(url, await token({ sub: "someone-else" }))).status).toBe(200);
  });

  it("asks for a missing scope with 403", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_SCOPES: "plunk" });
    const res = await listTools(url, await token({ scope: "openid" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
  });

  it("holds clients to the allowlist when one is set", async () => {
    const url = await start({ PLUNK_MCP_OAUTH_CLIENTS: "https://chatgpt.com/oauth/client.json" });
    expect((await listTools(url, await token())).status).toBe(401);
    expect((await listTools(url, await token({ client_id: "https://chatgpt.com/oauth/client.json" }))).status).toBe(200);
  });

  it("still accepts the static token beside sign-in", async () => {
    const secret = "s".repeat(40);
    const url = await start({ PLUNK_MCP_BEARER_TOKEN: secret });
    expect((await listTools(url, secret)).status).toBe(200);
  });
});

describe("OAuth configuration", () => {
  const base = { PLUNK_API_KEY: "sk_test", PLUNK_MCP_TRANSPORT: "http", PLUNK_MCP_PORT: "0" };

  it("needs the public resource URL", async () => {
    const { stderr } = await expectStartupFailure({ ...base, PLUNK_MCP_OAUTH_ISSUER: "https://id.example.com" });
    expect(stderr).toMatch(/PLUNK_MCP_RESOURCE_URL is required/);
  });

  it("lets nobody in until users are named or every user is allowed", async () => {
    const { stderr } = await expectStartupFailure({
      ...base,
      PLUNK_MCP_OAUTH_ISSUER: "https://id.example.com",
      PLUNK_MCP_RESOURCE_URL: "https://mcp.example.com/mcp",
    });
    expect(stderr).toMatch(/PLUNK_MCP_OAUTH_SUBJECTS/);
  });

  it("needs https for a remote provider", async () => {
    const { stderr } = await expectStartupFailure({
      ...base,
      PLUNK_MCP_OAUTH_ISSUER: "http://id.example.com",
      PLUNK_MCP_RESOURCE_URL: "https://mcp.example.com/mcp",
      PLUNK_MCP_OAUTH_SUBJECTS: "x",
    });
    expect(stderr).toMatch(/must be an https URL/);
  });

  it("needs the resource path to match where the server is mounted", async () => {
    const { stderr } = await expectStartupFailure({
      ...base,
      PLUNK_MCP_OAUTH_ISSUER: "https://id.example.com",
      PLUNK_MCP_RESOURCE_URL: "https://mcp.example.com/plunk",
      PLUNK_MCP_OAUTH_SUBJECTS: "x",
    });
    expect(stderr).toMatch(/PLUNK_MCP_PATH to match/);
  });

  it("counts as authentication for a wide bind", async () => {
    const { stderr } = await expectStartupFailure({
      ...base,
      PLUNK_MCP_HOST: "0.0.0.0",
      PLUNK_MCP_OAUTH_ISSUER: "https://id.example.com",
      PLUNK_MCP_RESOURCE_URL: "https://mcp.example.com/mcp",
    });
    expect(stderr).not.toMatch(/no authentication is set/);
  });
});
