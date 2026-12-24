import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENTRY = path.join(ROOT, "dist", "index.js");

/** The 2026-07-28 envelope claim. Its absence is what pins a connection to the 2025 era. */
export const MODERN_ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": { elicitation: {} },
};

const envelopeFor = (opts: SessionOptions) =>
  opts.capabilities
    ? { ...MODERN_ENVELOPE, "io.modelcontextprotocol/clientCapabilities": opts.capabilities }
    : MODERN_ENVELOPE;

export type ElicitAnswer =
  | { action: "accept"; content: { confirm: boolean } }
  | { action: "decline" };

export type SessionOptions = {
  env?: Record<string, string>;
  args?: string[];
  /** Client capabilities at initialize. Omit `elicitation` to simulate a client that cannot prompt. */
  capabilities?: Record<string, unknown>;
  /** How the simulated human answers a push-style (2025-era) elicitation. */
  answer?: ElicitAnswer;
  era?: "legacy" | "modern";
};

/**
 * Drives the built server over stdio the way a client would, answering any
 * elicitation it asks for. Deliberately exercises the real binary rather than
 * calling handlers directly: the read-only gate lives in registration and the
 * confirmation gate lives in the protocol round-trip, so neither is observable
 * from inside the process.
 */
export class Session {
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private nextId = 100;
  private pending = new Map<number, (m: any) => void>();
  readonly messages: any[] = [];
  readonly prompts: string[] = [];
  stderr = "";

  constructor(private opts: SessionOptions = {}) {
    this.proc = spawn("node", [ENTRY, ...(opts.args ?? [])], {
      env: {
        ...process.env,
        PLUNK_API_KEY: "sk_test",
        // Unroutable on purpose: no test may depend on a reachable Plunk.
        PLUNK_API_URL: "http://127.0.0.1:9",
        ...opts.env,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stderr.on("data", (d) => (this.stderr += d));
    this.proc.stdout.on("data", (d) => this.consume(String(d)));
  }

  private consume(chunk: string) {
    this.buf += chunk;
    const lines = this.buf.split("\n");
    this.buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let msg: any;
      try { msg = JSON.parse(line); } catch { continue; }
      this.messages.push(msg);

      // Server-initiated elicitation (2025 era): answer as the human would.
      if (msg.method === "elicitation/create") {
        this.prompts.push(msg.params?.message ?? "");
        this.send({ jsonrpc: "2.0", id: msg.id, result: this.opts.answer ?? { action: "decline" } });
        continue;
      }
      const resolve = this.pending.get(msg.id);
      if (resolve) { this.pending.delete(msg.id); resolve(msg); }
    }
  }

  private send(obj: unknown) {
    if (!this.proc.killed) this.proc.stdin.write(JSON.stringify(obj) + "\n");
  }

  request(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    const meta = this.opts.era === "modern" ? { _meta: envelopeFor(this.opts) } : {};
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 5000);
      this.pending.set(id, (m) => { clearTimeout(timer); resolve(m); });
      this.send({ jsonrpc: "2.0", id, method, params: { ...params, ...meta } });
    });
  }

  async initialize() {
    const meta = this.opts.era === "modern" ? { _meta: envelopeFor(this.opts) } : {};
    const res = await this.request("initialize", {
      protocolVersion: this.opts.era === "modern" ? "2026-07-28" : "2025-11-25",
      capabilities: this.opts.capabilities ?? { elicitation: {} },
      clientInfo: { name: "test", version: "1" },
      ...meta,
    });
    this.send({ jsonrpc: "2.0", method: "notifications/initialized", params: { ...meta } });
    return res.result;
  }

  async listTools(): Promise<any[]> {
    return (await this.request("tools/list")).result?.tools ?? [];
  }

  /**
   * One tools/call. `inputResponses` carries a prior answer on a modern retry,
   * and `requestState` the state the server minted with its question.
   */
  async callTool(
    name: string,
    args: Record<string, unknown>,
    inputResponses?: Record<string, unknown>,
    requestState?: string,
  ) {
    const params: Record<string, unknown> = { name, arguments: args };
    if (inputResponses) params.inputResponses = inputResponses;
    if (requestState) params.requestState = requestState;
    return await this.request("tools/call", params);
  }

  /** Asks, then answers the way a client does: same call, the answer, and the echoed state. */
  async answerTool(name: string, args: Record<string, unknown>, answers: Record<string, unknown>) {
    const first = await this.callTool(name, args);
    return await this.callTool(name, args, answers, first.result?.requestState);
  }

  /** The text of a tool result, whatever shape it came back in. */
  static text(response: any): string {
    return response?.result?.content?.[0]?.text ?? response?.error?.message ?? "";
  }

  async close() {
    this.proc.kill();
    await new Promise((r) => setTimeout(r, 10));
  }
}

/** Opens a session, runs the body, and always tears the process down. */
export async function withSession<T>(
  opts: SessionOptions,
  body: (s: Session) => Promise<T>,
): Promise<T> {
  const session = new Session(opts);
  try {
    await session.initialize();
    return await body(session);
  } finally {
    await session.close();
  }
}

/** Runs the server expecting it to refuse to start; resolves with exit code + stderr. */
export function expectStartupFailure(
  env: Record<string, string>,
  args: string[] = [],
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn("node", [ENTRY, ...args], {
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    proc.on("exit", (code) => resolve({ code, stderr }));
  });
}
