import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MODERN_ENVELOPE, expectStartupFailure } from "./helpers/session.js";

/**
 * The real binary in HTTP mode, driven with plain fetch the way a remote
 * client would. As with stdio, Plunk itself is unroutable: a tool that gets
 * past every gate fails at the socket, which is what proves it got past.
 */
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");
const TOKEN = "t".repeat(40);
const BULK = {
  name: "plunk_bulk_delete_campaigns",
  args: { ids: ["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"] },
  key: "confirm_plunk_bulk_delete_campaigns",
};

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

let nextId = 1;

/** One JSON-RPC exchange; reads the answer from JSON or from an SSE stream. */
async function rpc(
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  opts: { modern?: boolean; headers?: Record<string, string> } = {},
) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(opts.modern ? { "mcp-protocol-version": "2026-07-28", "mcp-method": method } : {}),
      ...(opts.modern && typeof params.name === "string" ? { "mcp-name": params.name } : {}),
      ...opts.headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method,
      params: opts.modern ? { ...params, _meta: MODERN_ENVELOPE } : params,
    }),
  });
  const text = await res.text();
  let body: any;
  if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const events = text
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)));
    body = events.find((e) => "result" in e || "error" in e);
  } else {
    body = text ? JSON.parse(text) : undefined;
  }
  return { status: res.status, body };
}

const textOf = (body: any): string => body?.result?.content?.[0]?.text ?? body?.error?.message ?? "";

describe("HTTP transport", () => {
  it("answers health checks without authentication", async () => {
    const url = await start({ PLUNK_MCP_BEARER_TOKEN: TOKEN });
    const res = await fetch(new URL("/healthz", url));
    expect(res.status).toBe(200);
  });

  it("serves 2025-era clients statelessly", async () => {
    const url = await start();
    const init = await rpc(url, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("plunk-mcp");
    const list = await rpc(url, "tools/list");
    expect(list.body.result.tools.length).toBeGreaterThan(90);
  });

  it("serves 2026-07-28 clients and their confirmation round-trip", async () => {
    const url = await start();
    const asked = await rpc(url, "tools/call", { name: BULK.name, arguments: BULK.args }, { modern: true });
    expect(asked.body.result.resultType).toBe("input_required");
    expect(asked.body.result.requestState).toBeTruthy();

    // A fresh server instance answers the retry: the signed state is what carries the question over.
    const answered = await rpc(
      url,
      "tools/call",
      {
        name: BULK.name,
        arguments: BULK.args,
        inputResponses: { [BULK.key]: { action: "accept", content: { confirm: true } } },
        requestState: asked.body.result.requestState,
      },
      { modern: true },
    );
    expect(textOf(answered.body)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
  });

  it("lets 2026-07-28 clients cache the tool list and discovery", async () => {
    const url = await start();
    for (const method of ["tools/list", "server/discover"]) {
      const { body } = await rpc(url, method, {}, { modern: true });
      expect(body.result.ttlMs, method).toBe(3_600_000);
      expect(body.result.cacheScope, method).toBe("private");
    }
  });

  // Each HTTP request gets a new server instance; used approvals must outlive it.
  it("accepts an approval only once across requests", async () => {
    const url = await start();
    const call = { name: BULK.name, arguments: BULK.args };
    const asked = await rpc(url, "tools/call", call, { modern: true });
    const answer = {
      ...call,
      requestState: asked.body.result.requestState,
      inputResponses: { [`confirm_${BULK.name}`]: { action: "accept", content: { confirm: true } } },
    };
    expect(textOf((await rpc(url, "tools/call", answer, { modern: true })).body)).not.toContain("already used");
    expect(textOf((await rpc(url, "tools/call", answer, { modern: true })).body)).toContain("already used");
  });

  it("refuses gated tools to 2025-era clients, saying why", async () => {
    const url = await start();
    const res = await rpc(url, "tools/call", { name: BULK.name, arguments: BULK.args });
    expect(textOf(res.body)).toContain("2025 MCP protocol over HTTP");
  });

  it("lets ungated tools through to 2025-era clients", async () => {
    const url = await start();
    const res = await rpc(url, "tools/call", { name: "plunk_list_segments", arguments: {} });
    expect(textOf(res.body)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
  });

  // The SDK stops at 4 MiB unless told otherwise, which is smaller than an image Plunk accepts.
  it.each([{ modern: false }, { modern: true }])("takes a 10 MB image upload (modern: $modern)", async ({ modern }) => {
    const url = await start();
    const content = Buffer.alloc(10_000_000, 1).toString("base64");
    const res = await rpc(
      url,
      "tools/call",
      { name: "plunk_upload_image", arguments: { filename: "x.png", contentType: "image/png", content } },
      { modern },
    );
    expect(res.status).toBe(200);
    expect(textOf(res.body)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
  });

  it("refuses a body over 16 MiB, with or without a declared length", async () => {
    const url = await start();
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const big = Buffer.alloc(16 * 1024 * 1024 + 1, 0x20);
    // The server may answer and hang up before the whole body is sent.
    const declared = await fetch(url, { method: "POST", headers, body: big }).catch(() => undefined);
    if (declared) expect(declared.status).toBe(413);
    const streamed = await fetch(url, {
      method: "POST",
      headers,
      body: new Blob([big]).stream(),
      duplex: "half",
    } as RequestInit).catch(() => undefined);
    if (streamed) expect(streamed.status).toBe(413);
    expect((await fetch(new URL("/healthz", url))).status).toBe(200);
  });

  it("refuses tool arguments with too many elements, and keeps serving", async () => {
    const url = await start();
    const contacts = (n: number) => Array.from({ length: n }, (_, i) => ({ email: `p${i}@example.com` }));
    const over = await rpc(url, "tools/call", { name: "plunk_import_contacts", arguments: { contacts: contacts(50_001) } });
    expect(over.body.result.isError).toBe(true);
    expect(textOf(over.body)).toContain("100000");
    // A large but reasonable import still gets as far as Plunk.
    const under = await rpc(url, "tools/call", { name: "plunk_import_contacts", arguments: { contacts: contacts(10_000) } });
    expect(textOf(under.body)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
  });

  it("returns 404 off the MCP path", async () => {
    const url = await start();
    const res = await fetch(new URL("/elsewhere", url), { method: "POST", body: "{}" });
    expect(res.status).toBe(404);
  });

  it("mounts at a configured path", async () => {
    const url = await start({ PLUNK_MCP_PATH: "/plunk/mcp/" });
    expect(new URL(url).pathname).toBe("/plunk/mcp");
  });
});

describe("HTTP authentication and origin checks", () => {
  it("requires the bearer token when one is set", async () => {
    const url = await start({ PLUNK_MCP_BEARER_TOKEN: TOKEN });
    const none = await rpc(url, "tools/list");
    expect(none.status).toBe(401);
    const wrong = await rpc(url, "tools/list", {}, { headers: { authorization: `Bearer ${"x".repeat(40)}` } });
    expect(wrong.status).toBe(401);
    const right = await rpc(url, "tools/list", {}, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(right.status).toBe(200);
  });

  it("rejects an unexpected Host header", async () => {
    const url = await start();
    const res = await fetch(url, {
      method: "POST",
      headers: { host: "evil.example", "content-type": "application/json" },
      body: "{}",
    }).catch(() => undefined);
    // Node's fetch may refuse to override Host; when it does, the check is covered by the Origin test.
    // The SDK's check answers a rebinding attempt with a 4xx before any MCP handling.
    if (res) expect([400, 403]).toContain(res.status);
  });

  it("rejects a browser Origin that is not allowed", async () => {
    const url = await start();
    const res = await rpc(url, "tools/list", {}, { headers: { origin: "https://evil.example" } });
    expect(res.status).toBe(403);
  });

  it("refuses to listen beyond loopback without authentication", async () => {
    const { code, stderr } = await expectStartupFailure({
      PLUNK_API_KEY: "sk_test",
      PLUNK_MCP_TRANSPORT: "http",
      PLUNK_MCP_HOST: "0.0.0.0",
      PLUNK_MCP_PORT: "0",
    });
    expect(code).toBe(1);
    expect(stderr).toMatch(/no authentication is set/);
  });

  it("refuses a short bearer token", async () => {
    const { code, stderr } = await expectStartupFailure({
      PLUNK_API_KEY: "sk_test",
      PLUNK_MCP_TRANSPORT: "http",
      PLUNK_MCP_BEARER_TOKEN: "short",
    });
    expect(code).toBe(1);
    expect(stderr).toMatch(/at least 32 characters/);
  });
});
