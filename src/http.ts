import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  type AuthInfo,
  type McpServerFactory,
} from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import type { HttpConfig } from "./config.js";
import { challenge, metadataPaths, protectedResourceMetadata, providerKeys, verifyAccessToken } from "./oauth.js";

/**
 * Streamable HTTP, stateless: every request is served by a fresh server
 * instance from the same factory stdio uses, so the two transports cannot
 * drift apart. Nothing is kept between requests, which is what lets this sit
 * behind a proxy, restart freely, and run as more than one replica (given a
 * shared PLUNK_MCP_STATE_SECRET).
 *
 * The 2026-07-28 protocol is served natively. 2025-era clients are served
 * statelessly too, one request at a time; the one thing they cannot do here
 * is answer a confirmation prompt (see server.ts).
 */

/** Largest request body accepted. An image upload's base64 is the biggest thing a tool takes. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;

/**
 * Most array elements and object keys, together, in one tool call's arguments.
 * A small body can hold millions of them, and validating those can exhaust
 * memory (GHSA-46jr-4wx8-v453). Contact import is the largest legitimate use;
 * its `csv` form is one string, so it is not held to this.
 */
export const MAX_INPUT_ELEMENTS = 100_000;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Constant-time comparison; hashing first makes the lengths equal. */
const sameToken = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/**
 * Who is calling, or the response that turns them away. A static token and
 * sign-in can both be configured: the token for scripts and self-hosted
 * front-ends, sign-in for assistants that connect by URL. With neither there
 * is nothing to check: config refuses to start that way on anything but
 * loopback, unless a proxy in front is declared to check instead.
 */
async function authenticate(
  request: Request,
  cfg: HttpConfig,
  keys: JWTVerifyGetKey | undefined,
): Promise<AuthInfo | Response | undefined> {
  if (!cfg.bearerToken && !cfg.oauth) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  const token = match?.[1].trim();

  if (token && cfg.bearerToken && sameToken(token, cfg.bearerToken)) {
    return { token, clientId: "bearer", scopes: [] };
  }

  if (cfg.oauth && keys) {
    if (!token) {
      return json(401, { error: "invalid_token", error_description: "Sign in to use this server." }, {
        "www-authenticate": challenge(cfg.oauth),
      });
    }
    const result = await verifyAccessToken(token, cfg.oauth, keys);
    if ("status" in result) {
      console.error(`plunk-mcp: refused a token: ${result.reason}`);
      return json(result.status, { error: result.error }, { "www-authenticate": challenge(cfg.oauth, result.error) });
    }
    return result;
  }

  return json(
    401,
    { error: "invalid_token", error_description: "A valid bearer token is required." },
    { "www-authenticate": 'Bearer error="invalid_token"' },
  );
}

/**
 * Browsers send an Origin; MCP clients usually do not. When one is sent it
 * must be one of the allowed hosts, so a web page cannot drive the server
 * from a visitor's browser.
 */
function checkOrigin(request: Request, cfg: HttpConfig): Response | undefined {
  const origin = request.headers.get("origin");
  if (!origin || cfg.allowedHosts.length === 0) return undefined;
  let hostname: string;
  try {
    const url = new URL(origin);
    hostname = url.hostname.includes(":") && !url.hostname.startsWith("[") ? `[${url.hostname}]` : url.hostname;
  } catch {
    return json(403, { error: "forbidden", error_description: "Invalid Origin header." });
  }
  return cfg.allowedHosts.includes(hostname.toLowerCase())
    ? undefined
    : json(403, { error: "forbidden", error_description: `Origin ${origin} is not allowed.` });
}

/** Builds the web Request the SDK handler takes from Node's request. */
function toWebRequest(req: IncomingMessage, signal: AbortSignal): Request {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(url, {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
    signal,
    // Required by Node's fetch for a streamed request body.
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit);
}

/** Writes a web Response, streaming its body so SSE reaches the client as it is produced. */
async function sendWebResponse(response: Response, res: ServerResponse): Promise<void> {
  res.statusCode = response.status;
  response.headers.forEach((value, name) => res.appendHeader(name, value));
  if (!response.body) {
    res.end();
    return;
  }
  res.flushHeaders();
  await new Promise<void>((resolve) => {
    const body = Readable.fromWeb(response.body as any);
    body.on("error", () => res.destroy());
    res.on("close", resolve);
    body.pipe(res);
  });
}

export type RunningHttp = { server: Server; url: string; close: () => Promise<void> };

export async function serveHttp(
  cfg: HttpConfig,
  factory: McpServerFactory,
  keys: JWTVerifyGetKey | undefined = cfg.oauth ? providerKeys(cfg.oauth.issuer) : undefined,
): Promise<RunningHttp> {
  const metadataAt = new Set(cfg.oauth ? metadataPaths(cfg.oauth) : []);
  const mcp = createMcpHandler(factory, {
    onerror: (err) => console.error(`plunk-mcp: ${err.message}`),
    // The SDK's own default is 4 MiB, too small for an image upload.
    maxRequestBodySize: MAX_BODY_BYTES,
  });

  const route = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    // Unauthenticated and outside the MCP path: for container health checks.
    if (url.pathname === "/healthz" && request.method === "GET") {
      return new Response("ok\n", { headers: { "content-type": "text/plain" } });
    }
    // Public by design: it only says where to sign in.
    if (cfg.oauth && metadataAt.has(url.pathname) && request.method === "GET") {
      return json(200, protectedResourceMetadata(cfg.oauth), {
        "access-control-allow-origin": "*",
        "cache-control": "max-age=3600",
      });
    }
    if (url.pathname !== cfg.path) {
      return json(404, { error: "not_found" });
    }

    const rejected =
      (cfg.allowedHosts.length > 0 ? hostHeaderValidationResponse(request, cfg.allowedHosts) : undefined) ??
      checkOrigin(request, cfg);
    if (rejected) return rejected;

    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > MAX_BODY_BYTES) {
      return json(413, { error: "payload_too_large" });
    }

    const auth = await authenticate(request, cfg, keys);
    if (auth instanceof Response) return auth;
    return mcp.fetch(request, { authInfo: auth });
  };

  const server = createServer(async (req, res) => {
    const aborter = new AbortController();
    res.on("close", () => aborter.abort());
    try {
      await sendWebResponse(await route(toWebRequest(req, aborter.signal)), res);
    } catch (err) {
      console.error(`plunk-mcp: ${err instanceof Error ? err.message : String(err)}`);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: "internal_error" }));
      } else {
        res.destroy();
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : cfg.port;
  const host = cfg.host.includes(":") ? `[${cfg.host}]` : cfg.host;

  return {
    server,
    url: `http://${host}:${port}${cfg.path}`,
    close: async () => {
      // Stop accepting, then drop idle keep-alive connections at once rather
      // than waiting out the client's timeout: otherwise `docker stop` waits,
      // and a reused connection can still reach a server that is shutting down.
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeIdleConnections();
      await mcp.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
