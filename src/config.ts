/**
 * Everything the server reads from its environment and command line, parsed
 * once and validated up front, so a misconfiguration fails at startup with one
 * clear message instead of on every tool call.
 *
 * Projects come in one of two shapes:
 *
 *   One project      PLUNK_API_KEY (or PLUNK_MCP_API_KEY), optional PLUNK_PUBLIC_KEY.
 *                    Tools take no `project` argument. This is the v2 setup, unchanged.
 *
 *   Several          PLUNK_API_KEY_1, PLUNK_API_KEY_2, … with optional
 *                    PLUNK_PUBLIC_KEY_<n> and PLUNK_PROJECT_NAME_<n> beside each.
 *                    Every tool then requires a `project` argument naming one.
 *
 * Numbered rather than named variables, so the documentation is the same for
 * everyone and a deployment's env file never has to encode project names.
 */

export type ProjectConfig = {
  /** The number from the variable name, or 0 for the single-project shape. */
  slot: number;
  apiKey: string;
  publicKey?: string;
  /** PLUNK_PROJECT_NAME_<n>, when set. Otherwise a label is detected at startup. */
  name?: string;
};

/**
 * Serving over Streamable HTTP rather than stdio. Off unless asked for, so
 * every existing stdio setup is unchanged.
 */
export type HttpConfig = {
  host: string;
  port: number;
  /** Where the MCP endpoint is mounted, e.g. "/mcp". */
  path: string;
  /** Host header values accepted, against DNS rebinding. Empty: not checked. */
  allowedHosts: string[];
  /** A static bearer token clients must send. Unset: no token is asked for. */
  bearerToken?: string;
  /** HMAC key for confirmation round-trips; random per process when unset. */
  stateSecret?: string;
  /** Sign-in through an OAuth / OpenID Connect provider, when configured. */
  oauth?: OAuthConfig;
};

export type OAuthConfig = {
  /** The provider's issuer URL, exactly as its discovery document states it. */
  issuer: string;
  /** This server's public URL, the token's audience (RFC 8707) unless `audience` is set. */
  resource: string;
  /** What `aud` must contain. Defaults to `resource`. */
  audience: string;
  /** Scopes a token must carry, all of them. May be empty. */
  scopes: string[];
  /** Accepted `client_id`s. Empty: any client the provider issued a token to. */
  clients: string[];
  /** Accepted `sub`s. Empty only when anyUser is set. */
  subjects: string[];
  anyUser: boolean;
};

export type Config = {
  apiUrl?: string;
  http?: HttpConfig;
  projects: ProjectConfig[];
  /** True when the numbered variables are in use, even if only one is set. */
  multi: boolean;
  readOnly: boolean;
  allowUnconfirmed: boolean;
  /** Notes for stderr that do not stop startup. */
  warnings: string[];
};

export class ConfigError extends Error {}

const isTruthy = (v: string | undefined) =>
  Boolean(v) && ["1", "true", "yes", "on"].includes(v!.trim().toLowerCase());

const clean = (v: string | undefined) => v?.trim() || undefined;

const NUMBERED_KEY = /^PLUNK_API_KEY_(\d+)$/;

function checkSecret(value: string, variable: string): void {
  // Caught here rather than letting every tool 401 one call at a time.
  if (value.startsWith("pk_")) {
    throw new ConfigError(
      `${variable} is a public key (pk_*), but this server needs a secret key (sk_*). ` +
        `Public keys can only track events. Put the secret key in ${variable}, and the public key ` +
        `in the matching PLUNK_PUBLIC_KEY variable if you want event tracking in one request.`,
    );
  }
}

function checkPublic(value: string | undefined, variable: string): void {
  if (value && !value.startsWith("pk_")) {
    throw new ConfigError(`${variable} must be a public key (pk_*).`);
  }
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

function loadHttp(env: NodeJS.ProcessEnv, argv: string[], warnings: string[]): HttpConfig | undefined {
  const transport = clean(env.PLUNK_MCP_TRANSPORT)?.toLowerCase();
  if (transport && transport !== "http" && transport !== "stdio") {
    throw new ConfigError(`PLUNK_MCP_TRANSPORT must be "stdio" or "http", received "${transport}".`);
  }
  if (!argv.includes("--http") && transport !== "http") {
    return undefined;
  }

  const host = clean(env.PLUNK_MCP_HOST) ?? "127.0.0.1";
  const portText = clean(env.PLUNK_MCP_PORT) ?? "3000";
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new ConfigError(`PLUNK_MCP_PORT must be a port number, received "${portText}".`);
  }
  let path = clean(env.PLUNK_MCP_PATH) ?? "/mcp";
  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/+$/, "") || "/";

  const listed = (clean(env.PLUNK_MCP_ALLOWED_HOSTS) ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  // Bound to loopback, only local names can be legitimate; elsewhere the
  // operator has to say which public names the server answers to.
  const allowedHosts = listed.length > 0 ? listed : LOOPBACK.has(host) ? ["localhost", "127.0.0.1", "[::1]"] : [];

  const bearerToken = clean(env.PLUNK_MCP_BEARER_TOKEN);
  if (bearerToken && bearerToken.length < 32) {
    throw new ConfigError("PLUNK_MCP_BEARER_TOKEN must be at least 32 characters. `openssl rand -hex 32` makes one.");
  }

  const hasOAuth = Boolean(clean(env.PLUNK_MCP_OAUTH_ISSUER));
  // Anyone who can reach this port can act on every configured project. A
  // server on loopback is reachable only from this machine; anything wider
  // needs sign-in, a token, or an explicit statement that something in front checks.
  if (!LOOPBACK.has(host) && !bearerToken && !hasOAuth && !isTruthy(env.PLUNK_MCP_AUTH_HANDLED_UPSTREAM)) {
    throw new ConfigError(
      `PLUNK_MCP_HOST is ${host}, which other machines can reach, and no authentication is set. ` +
        `Set PLUNK_MCP_OAUTH_ISSUER (sign-in through your identity provider), PLUNK_MCP_BEARER_TOKEN, ` +
        `or PLUNK_MCP_AUTH_HANDLED_UPSTREAM=true if a proxy in front of this server already ` +
        `authenticates every request.`,
    );
  }
  if (!LOOPBACK.has(host) && allowedHosts.length === 0) {
    warnings.push(
      "PLUNK_MCP_ALLOWED_HOSTS is not set, so the Host header is not checked. Set it to the public name(s) this server answers to.",
    );
  }

  const oauth = loadOAuth(env, path);

  const stateSecret = clean(env.PLUNK_MCP_STATE_SECRET);
  if (stateSecret && Buffer.byteLength(stateSecret) < 32) {
    throw new ConfigError("PLUNK_MCP_STATE_SECRET must be at least 32 bytes. `openssl rand -hex 32` makes one.");
  }

  return { host, port, path, allowedHosts, bearerToken, stateSecret, oauth };
}

const list = (v: string | undefined, sep = /[\s,]+/) => (clean(v) ?? "").split(sep).map((x) => x.trim()).filter(Boolean);

function absoluteUrl(value: string, variable: string, allowHttpLoopback: boolean): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${variable} must be an absolute URL, received "${value}".`);
  }
  const loopback = LOOPBACK.has(url.hostname) || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(allowHttpLoopback && loopback && url.protocol === "http:")) {
    throw new ConfigError(`${variable} must be an https URL, received "${value}".`);
  }
  return url;
}

function loadOAuth(env: NodeJS.ProcessEnv, path: string): OAuthConfig | undefined {
  const issuer = clean(env.PLUNK_MCP_OAUTH_ISSUER);
  if (!issuer) return undefined;
  // http only for a provider on this machine, which is how the tests run one.
  absoluteUrl(issuer, "PLUNK_MCP_OAUTH_ISSUER", true);

  const resource = clean(env.PLUNK_MCP_RESOURCE_URL);
  if (!resource) {
    throw new ConfigError(
      "PLUNK_MCP_RESOURCE_URL is required with PLUNK_MCP_OAUTH_ISSUER: the public URL clients connect to, " +
        "e.g. https://mcp.example.com/mcp. Tokens must be issued for it.",
    );
  }
  const resourceUrl = absoluteUrl(resource, "PLUNK_MCP_RESOURCE_URL", true);
  if ((resourceUrl.pathname.replace(/\/+$/, "") || "/") !== path) {
    throw new ConfigError(
      `PLUNK_MCP_RESOURCE_URL ends in ${resourceUrl.pathname}, but the server is mounted at ${path}. ` +
        `Set PLUNK_MCP_PATH to match, so clients find the sign-in details where they look for them.`,
    );
  }

  const subjects = list(env.PLUNK_MCP_OAUTH_SUBJECTS);
  const anyUser = isTruthy(env.PLUNK_MCP_OAUTH_ANY_USER);
  // A provider usually has more users than this server should: family, other
  // apps' accounts. Nobody gets in by default.
  if (subjects.length === 0 && !anyUser) {
    throw new ConfigError(
      "Set PLUNK_MCP_OAUTH_SUBJECTS to the user id(s) (the token's `sub`) allowed to use this server, " +
        "or PLUNK_MCP_OAUTH_ANY_USER=true if every user your provider signs in may act on these Plunk projects.",
    );
  }

  return {
    issuer,
    resource,
    audience: clean(env.PLUNK_MCP_OAUTH_AUDIENCE) ?? resource,
    scopes: list(env.PLUNK_MCP_OAUTH_SCOPES),
    clients: list(env.PLUNK_MCP_OAUTH_CLIENTS),
    subjects,
    anyUser,
  };
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: string[]): Config {
  const warnings: string[] = [];

  const urlFlag = argv.find((a) => a.startsWith("--api-url="))?.slice("--api-url=".length);
  const apiUrl = clean(urlFlag) ?? clean(env.PLUNK_MCP_API_URL) ?? clean(env.PLUNK_API_URL);
  if (apiUrl && !/^https?:\/\//.test(apiUrl)) {
    throw new ConfigError(`PLUNK_API_URL must be an absolute http(s) URL, received "${apiUrl}".`);
  }

  const numbered = Object.keys(env)
    .map((k) => NUMBERED_KEY.exec(k))
    .filter((m): m is RegExpExecArray => m !== null && Boolean(clean(env[m[0]])))
    .map((m) => Number(m[1]))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);

  let projects: ProjectConfig[];

  if (numbered.length > 0) {
    // A self-hosted Plunk server's own environment carries a PLUNK_API_KEY that
    // belongs to its platform-notification project. Once numbered keys are in
    // use it is ignored, so that key can never slip in as an extra project.
    if (clean(env.PLUNK_API_KEY) || clean(env.PLUNK_MCP_API_KEY)) {
      warnings.push(
        "PLUNK_API_KEY / PLUNK_MCP_API_KEY are ignored because numbered PLUNK_API_KEY_<n> variables are set.",
      );
    }
    if (clean(env.PLUNK_PUBLIC_KEY)) {
      throw new ConfigError(
        "PLUNK_PUBLIC_KEY cannot be combined with numbered keys. Use PLUNK_PUBLIC_KEY_<n> beside each PLUNK_API_KEY_<n>.",
      );
    }
    projects = numbered.map((slot) => {
      const apiKey = clean(env[`PLUNK_API_KEY_${slot}`])!;
      const publicKey = clean(env[`PLUNK_PUBLIC_KEY_${slot}`]);
      checkSecret(apiKey, `PLUNK_API_KEY_${slot}`);
      checkPublic(publicKey, `PLUNK_PUBLIC_KEY_${slot}`);
      return { slot, apiKey, publicKey, name: clean(env[`PLUNK_PROJECT_NAME_${slot}`]) };
    });
    const orphans = Object.keys(env)
      .map((k) => /^PLUNK_(?:PUBLIC_KEY|PROJECT_NAME)_(\d+)$/.exec(k))
      .filter((m): m is RegExpExecArray => m !== null && !numbered.includes(Number(m[1])))
      .map((m) => m[0]);
    if (orphans.length > 0) {
      warnings.push(`Ignored because no matching PLUNK_API_KEY_<n> is set: ${orphans.join(", ")}.`);
    }
  } else {
    // PLUNK_MCP_API_KEY wins over PLUNK_API_KEY for the same reason as above:
    // on a Plunk server's host, PLUNK_API_KEY already means something else.
    const apiKey = clean(env.PLUNK_MCP_API_KEY) ?? clean(env.PLUNK_API_KEY);
    if (!apiKey) {
      throw new ConfigError(
        "No Plunk API key. Set PLUNK_API_KEY to a project's secret key (sk_*), from the Plunk " +
          "dashboard under Settings → API keys. For several projects, use PLUNK_API_KEY_1, " +
          "PLUNK_API_KEY_2 and so on instead.",
      );
    }
    const publicKey = clean(env.PLUNK_PUBLIC_KEY);
    checkSecret(apiKey, "PLUNK_API_KEY");
    checkPublic(publicKey, "PLUNK_PUBLIC_KEY");
    projects = [{ slot: 0, apiKey, publicKey, name: clean(env.PLUNK_PROJECT_NAME) }];
  }

  const http = loadHttp(env, argv, warnings);

  return {
    apiUrl,
    http,
    projects,
    multi: numbered.length > 0,
    readOnly: argv.includes("--read-only") || isTruthy(env.PLUNK_READ_ONLY),
    allowUnconfirmed: isTruthy(env.PLUNK_ALLOW_UNCONFIRMED_SENDS),
    warnings,
  };
}
