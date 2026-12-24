import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  CLIENT_CAPABILITIES_META_KEY,
  McpServer,
  acceptedContent,
  createRequestStateCodec,
  inputRequired,
  type CallToolResult,
  type InputRequiredResult,
  type RequestStateCodec,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  PREVIEW_TOOL,
  PREVIEW_URI,
  UI_EXTENSION,
  campaignPreview,
  previewOutputSchema,
  previewResource,
  previewResourceMeta,
  previewToolMeta,
  readPreview,
  supportsViews,
} from "./apps/campaign-preview.js";
import { confirmationFor } from "./confirmations.js";
import { instructionsFor } from "./instructions.js";
import type { Project, ProjectRegistry } from "./projects.js";
import type { ToolDef } from "./types.js";

export const VERSION = "3.2.0";

const LIST_TTL_MS = 60 * 60 * 1000;

const CONFIRM_KEY = (tool: string) => `confirm_${tool}`;

/** Validated on the way back in: elicitation content is client-supplied. */
const ConfirmResponse = z.object({ confirm: z.boolean() });

const CONFIRM_REQUEST_SCHEMA = {
  type: "object" as const,
  properties: {
    confirm: {
      type: "boolean" as const,
      title: "Yes, go ahead",
      description: "Nothing happens unless this is ticked.",
    },
  },
  required: ["confirm"],
};

const text = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }] });
const refusal = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }], isError: true });

/**
 * What a confirmation was asked about: the tool, the project and a hash of the
 * exact arguments. Signed into `requestState`, so the answer that comes back
 * can only approve the call it was asked for, not a different recipient list
 * or another project, and cannot be invented without the prompt ever showing.
 */
type ConfirmState = { t: string; p: number; h: string; n: string };

const CONFIRM_TTL_SECONDS = 600;

/**
 * Approvals already acted on, until their state would have expired anyway.
 * Without this, resending an approved call within the ten minutes would send
 * the email again. Per process: copies behind a load balancer each keep their own.
 */
const spent = new Map<string, number>();

/** True the first time an approval is used, false ever after. */
function spend(nonce: string): boolean {
  const now = Date.now();
  for (const [n, expires] of spent) if (expires <= now) spent.delete(n);
  if (spent.has(nonce)) return false;
  // A minute over the state's own life, so the two clocks cannot leave a gap.
  spent.set(nonce, now + (CONFIRM_TTL_SECONDS + 60) * 1000);
  return true;
}

const argsHash = (args: unknown) => createHash("sha256").update(stableJson(args)).digest("base64url");

/** JSON with sorted keys, so the same arguments always hash the same. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as any)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stableJson((v as any)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * One codec per process. Over HTTP every round of a confirmation may reach a
 * fresh server instance, so the key has to outlive any one of them; set
 * PLUNK_MCP_STATE_SECRET when several processes share the traffic.
 */
export function confirmationCodec(secret?: string): RequestStateCodec<ConfirmState> {
  return createRequestStateCodec<ConfirmState>({
    key: secret ?? randomBytes(32),
    ttlSeconds: CONFIRM_TTL_SECONDS,
    // Bound to the caller too, so one client's approval is useless to another.
    bind: (ctx) => `${ctx.mcpReq.method}\0${ctx.http?.authInfo?.clientId ?? ""}`,
  });
}

export type ServerOptions = {
  registry: ProjectRegistry;
  tools: ToolDef[];
  readOnly: boolean;
  era: "legacy" | "modern";
  allowUnconfirmed: boolean;
  codec: RequestStateCodec<ConfirmState>;
  /** Serving 2025-era traffic over stateless HTTP, where a push-style prompt has no way back. */
  statelessLegacy?: boolean;
  /** Most array elements and object keys one call's arguments may hold. Unset means no limit. */
  maxInputElements?: number;
};

/**
 * Requires a human to approve before an irreversible, wide action proceeds.
 *
 * Confirmation is deliberately not a tool argument: the model could set that
 * itself, which would make the gate theatre. It arrives instead through an
 * elicitation round-trip, on a channel the model never writes to — so a `true`
 * here originated with the person at the keyboard.
 *
 * Modern (2026-07-28) connections get the pull-style `input_required` result.
 * Legacy 2025-era connections still have the push-style `elicitInput` request,
 * so they are served rather than refused. A client that can do neither cannot
 * send, which is the safe direction for mass email; PLUNK_ALLOW_UNCONFIRMED_SENDS
 * is the documented way out for headless automation.
 *
 * Returns a result to hand back to the client, or `undefined` to proceed.
 */
async function confirmationGate(
  tool: ToolDef,
  args: any,
  project: Project,
  opts: ServerOptions,
  ctx: ServerContext,
): Promise<CallToolResult | InputRequiredResult | undefined> {
  const builder = confirmationFor(tool.name);
  if (!builder || opts.allowUnconfirmed) {
    return undefined;
  }

  const key = CONFIRM_KEY(tool.name);
  const responses = ctx.mcpReq?.inputResponses;

  if (responses && key in responses) {
    // The SDK has already checked the state's signature, expiry and binding
    // (the verify hook below) before this handler runs; what is left is
    // whether it was minted for this very call.
    const state = ctx.mcpReq.requestState<ConfirmState>();
    if (!state || state.t !== tool.name || state.p !== project.slot || state.h !== argsHash(args)) {
      return refusal("This confirmation was not asked for this call, so nothing was sent or deleted. Call the tool again to be asked.");
    }
    // Already answered on a previous round. Anything short of an explicit true
    // — declined, cancelled, or malformed — stops here rather than re-asking,
    // so a refusal cannot be ground down by repetition.
    const answer = acceptedContent(responses, key, ConfirmResponse);
    if (answer?.confirm !== true) {
      return refusal("Not confirmed — nothing was sent or deleted.");
    }
    return spend(state.n)
      ? undefined
      : refusal("This approval was already used, so nothing more was done. Check whether the first call went through before asking again.");
  }

  const built = await builder(args, project.client);
  if (built === null) {
    return undefined;
  }
  // With several projects, the person approving must see which one it hits.
  const message = opts.registry.multi ? `[${project.label}] ${built}` : built;

  if (opts.era === "modern") {
    return inputRequired({
      inputRequests: {
        [key]: inputRequired.elicit({ message, requestedSchema: CONFIRM_REQUEST_SCHEMA }),
      },
      requestState: await opts.codec.mint({ t: tool.name, p: project.slot, h: argsHash(args), n: randomUUID() }, ctx),
    });
  }

  if (opts.statelessLegacy) {
    // A 2025-era prompt is a request from server to client whose answer comes
    // back on the same session. Stateless HTTP has no session, so there is no
    // way back: say so rather than hang or fail obscurely.
    return refusal(
      `This action needs a person to confirm it, and this client speaks the 2025 MCP protocol over ` +
        `HTTP, which cannot carry the question back. Use a client on the 2026-07-28 protocol, run ` +
        `this server over stdio, or set PLUNK_ALLOW_UNCONFIRMED_SENDS=true and rely on the client's ` +
        `own per-tool approval.`,
    );
  }

  try {
    const result = await ctx.mcpReq.elicitInput({ message, requestedSchema: CONFIRM_REQUEST_SCHEMA });
    if (result.action === "accept" && (result.content as any)?.confirm === true) {
      return undefined;
    }
    return refusal("Not confirmed — nothing was sent or deleted.");
  } catch {
    return refusal(
      `This action needs human confirmation, and this MCP client cannot prompt for it. ` +
        `Run it from the Plunk dashboard, or set PLUNK_ALLOW_UNCONFIRMED_SENDS=true if you are ` +
        `running headless and accept that nothing will ask first.`,
    );
  }
}

/**
 * Whether this client can show the campaign preview. `undefined` when there is
 * no telling: a 2025-era client says so once, at initialize, and over stateless
 * HTTP that was another request.
 */
function showsViews(server: McpServer, ctx: ServerContext, opts: ServerOptions): boolean | undefined {
  if (opts.era === "modern") {
    const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined;
    return supportsViews(envelope?.[CLIENT_CAPABILITIES_META_KEY]);
  }
  if (opts.statelessLegacy) return undefined;
  return supportsViews(server.server.getClientCapabilities());
}

/**
 * Adds the campaign preview without changing anything for clients that cannot
 * show it. An `outputSchema` obliges a server to send structured content to
 * everyone, and some clients then give the model that instead of the text. So
 * the tool is registered plain, and its entry in tools/list is dressed per client:
 * - shows views: the view, the output schema, and structured results;
 * - does not: exactly the plain tool;
 * - unknown: the view only. The view then reads the text result.
 */
function addCampaignPreview(server: McpServer, opts: ServerOptions): void {
  server.registerResource(
    "campaign-preview",
    PREVIEW_URI,
    { ...previewResource, _meta: previewResourceMeta, cacheHint: { ttlMs: LIST_TTL_MS, cacheScope: "public" } },
    readPreview,
  );

  // `use` is marked experimental in the SDK. Should a later version drop it,
  // the server still starts and every tool still works, without the preview.
  server.server.use?.("tools/list", async (request, ctx, next) => {
    const result = (await next(request, ctx)) as { tools: any[] };
    const shows = showsViews(server, ctx, opts);
    if (shows === false) return result;
    return {
      ...result,
      tools: result.tools.map((t) =>
        t.name === PREVIEW_TOOL
          ? { ...t, _meta: previewToolMeta, ...(shows ? { outputSchema: previewOutputSchema } : {}) }
          : t,
      ),
    };
  });
}

/** One MCP server instance. Transports build one per connection (stdio) or per request (HTTP). */
export function buildServer(opts: ServerOptions): McpServer {
  const server = new McpServer(
    {
      name: "plunk-mcp",
      title: "Plunk",
      version: VERSION,
      description: "Email, contacts, campaigns, workflows and analytics in Plunk. Unofficial.",
      websiteUrl: "https://github.com/ignytehq/plunk-mcp",
    },
    {
      // The tools are fixed for the life of the process, so there is no change
      // to announce, and clients may keep the list (over 100 KB) for an hour.
      // Private, because with several projects it names them.
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
        extensions: { [UI_EXTENSION]: {} },
      },
      cacheHints: {
        "tools/list": { ttlMs: LIST_TTL_MS, cacheScope: "private" },
        "server/discover": { ttlMs: LIST_TTL_MS, cacheScope: "private" },
      },
      instructions: instructionsFor(opts.registry, opts.readOnly),
      requestState: { verify: (state, ctx) => opts.codec.verify(state, ctx) },
      maxToolInputElements: opts.maxInputElements,
    },
  );

  for (const base of opts.tools) {
    const tool = opts.registry.withProjectArgument(base);
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema as any,
        annotations: tool.annotations,
      },
      (async (input: any, ctx: ServerContext) => {
        let project: Project;
        let args: any = input;
        try {
          if (opts.registry.multi) {
            const { project: chosen, ...rest } = input ?? {};
            project = opts.registry.resolve(chosen);
            args = rest;
          } else {
            project = opts.registry.first;
          }
        } catch (err) {
          return refusal(err instanceof Error ? err.message : String(err));
        }

        const pending = await confirmationGate(base, args, project, opts, ctx);
        if (pending) {
          return pending;
        }
        // Cancelled while the prompt was being prepared or answered: do nothing.
        if (ctx.mcpReq.signal.aborted) {
          return refusal("Cancelled — nothing was sent or changed.");
        }
        try {
          const result = await base.handler(args, project.client);
          const reply = text(typeof result === "string" ? result : JSON.stringify(result, null, 2));
          if (base.name === PREVIEW_TOOL && showsViews(server, ctx, opts)) {
            return { ...reply, structuredContent: campaignPreview(result, args.id, opts.registry.multi ? project.label : null) };
          }
          return reply;
        } catch (err) {
          // Returned as a result rather than thrown, so the model can read the
          // failure and correct itself instead of the call erroring out.
          return refusal(err instanceof Error ? err.message : String(err));
        }
      }) as any,
    );
  }

  if (opts.tools.some((t) => t.name === PREVIEW_TOOL)) {
    addCampaignPreview(server, opts);
  }

  return server;
}
