#!/usr/bin/env node
import {
  McpServer,
  acceptedContent,
  inputRequired,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { PlunkClient } from "./plunk.js";
import { confirmationFor } from "./confirmations.js";
import type { ToolDef } from "./types.js";
import {
  allTools,
  detectCapabilities,
  filterReadOnly,
  filterToolsByCapability,
} from "./tools/index.js";

const VERSION = "2.0.0";

const argv = process.argv.slice(2);

// PLUNK_MCP_API_KEY wins over PLUNK_API_KEY. A self-hosted Plunk API server
// uses PLUNK_API_KEY for its own platform-notification key, which belongs to a
// different project — without the override an agent running on that host is
// silently pointed at the wrong project's data.
const apiKey = (process.env.PLUNK_MCP_API_KEY ?? process.env.PLUNK_API_KEY)?.trim();
const urlFlag = argv.find((a) => a.startsWith("--api-url="))?.slice("--api-url=".length);
const apiUrl = urlFlag ?? (process.env.PLUNK_MCP_API_URL ?? process.env.PLUNK_API_URL)?.trim();
const publicKey = process.env.PLUNK_PUBLIC_KEY?.trim() || undefined;

const isTruthy = (v: string | undefined) =>
  Boolean(v) && ["1", "true", "yes", "on"].includes(v!.trim().toLowerCase());

const readOnly = argv.includes("--read-only") || isTruthy(process.env.PLUNK_READ_ONLY);
const allowUnconfirmed = isTruthy(process.env.PLUNK_ALLOW_UNCONFIRMED_SENDS);

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!apiKey) {
  die(
    "PLUNK_API_KEY environment variable is required. Create one in the Plunk dashboard " +
      "under Settings -> API Keys. (If PLUNK_API_KEY is already used for something else " +
      "in this environment, set PLUNK_MCP_API_KEY instead — it takes precedence.)",
  );
}

// Fail here rather than letting all 88 tools 401 one call at a time.
if (apiKey.startsWith("pk_")) {
  die(
    "PLUNK_API_KEY is a public key (pk_*), but this server needs the secret key (sk_*). " +
      "Public keys can only reach the event-tracking endpoint. Set the secret key as " +
      "PLUNK_API_KEY, and the public key as PLUNK_PUBLIC_KEY if you also want event tracking.",
  );
}

if (publicKey && !publicKey.startsWith("pk_")) {
  die("PLUNK_PUBLIC_KEY must be a public key (pk_*).");
}

if (apiUrl && !/^https?:\/\//.test(apiUrl)) {
  die(`PLUNK_API_URL must be an absolute http(s) URL, received "${apiUrl}".`);
}

const plunk = new PlunkClient(apiKey, apiUrl, publicKey);

// Read-only mode is enforced by never registering the tool, not by refusing it
// at call time: a tool absent from tools/list cannot be invoked even by name.
// The gate reads annotations.readOnlyHint, and annotationsFor() defaults to
// destructive, so an unclassified tool is excluded rather than leaked.
const registrableTools = readOnly ? filterReadOnly(allTools) : allTools;

/**
 * Capability detection runs once, before the first connection is served,
 * rather than racing the first tools/list. Bounded so a slow or unreachable
 * Plunk instance delays startup by seconds rather than hanging the client.
 */
async function resolveTools(): Promise<ToolDef[]> {
  if (isTruthy(process.env.PLUNK_SKIP_CAPABILITY_DETECTION)) {
    return registrableTools;
  }
  const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000).unref());
  try {
    const caps = await Promise.race([detectCapabilities(plunk), timeout]);
    if (caps === null) {
      console.error("plunk-mcp: capability detection timed out, exposing all tools");
      return registrableTools;
    }
    const available = filterToolsByCapability(registrableTools, caps);
    const hidden = registrableTools.length - available.length;
    if (hidden > 0) {
      console.error(
        `plunk-mcp: ${available.length}/${registrableTools.length} tools available on this instance ` +
          `(${hidden} hidden — capabilities not present). Detected: ${[...caps].sort().join(", ")}`,
      );
    }
    return available;
  } catch (err) {
    console.error("plunk-mcp: capability detection failed, exposing all tools:", err);
    return registrableTools;
  }
}


const CONFIRM_KEY = (tool: string) => `confirm_${tool}`;

/** Validated on the way back in: elicitation content is client-supplied. */
const ConfirmResponse = z.object({ confirm: z.boolean() });

const CONFIRM_REQUEST_SCHEMA = {
  type: "object" as const,
  properties: {
    confirm: {
      type: "boolean" as const,
      description: "Confirm this action. It cannot be undone.",
    },
  },
  required: ["confirm"],
};

const text = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }] });
const refusal = (t: string): CallToolResult => ({ content: [{ type: "text", text: t }], isError: true });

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
  ctx: ServerContext,
  era: "legacy" | "modern",
): Promise<CallToolResult | InputRequiredResult | undefined> {
  const builder = confirmationFor(tool.name);
  if (!builder || allowUnconfirmed) {
    return undefined;
  }

  const key = CONFIRM_KEY(tool.name);
  const responses = ctx.mcpReq?.inputResponses;

  if (responses && key in responses) {
    // Already answered on a previous round. Anything short of an explicit true
    // — declined, cancelled, or malformed — stops here rather than re-asking,
    // so a refusal cannot be ground down by repetition.
    const answer = acceptedContent(responses, key, ConfirmResponse);
    return answer?.confirm === true
      ? undefined
      : refusal("Not confirmed — nothing was sent or deleted.");
  }

  const message = await builder(args, plunk);
  if (message === null) {
    return undefined;
  }

  if (era === "modern") {
    return inputRequired({
      inputRequests: {
        [key]: inputRequired.elicit({
          message,
          requestedSchema: CONFIRM_REQUEST_SCHEMA,
        }),
      },
    });
  }

  try {
    const result = await ctx.mcpReq.elicitInput({
      message,
      requestedSchema: CONFIRM_REQUEST_SCHEMA,
    });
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

function buildServer(tools: ToolDef[], era: "legacy" | "modern"): McpServer {
  const server = new McpServer(
    { name: "plunk-mcp", version: VERSION },
    { capabilities: { tools: {} } },
  );

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema as any,
        annotations: tool.annotations,
      },
      (async (args: any, ctx: ServerContext) => {
        const pending = await confirmationGate(tool, args, ctx, era);
        if (pending) {
          return pending;
        }
        try {
          const result = await tool.handler(args, plunk);
          return text(typeof result === "string" ? result : JSON.stringify(result, null, 2));
        } catch (err) {
          // Returned as a result rather than thrown, so the model can read the
          // failure and correct itself instead of the call erroring out.
          return refusal(err instanceof Error ? err.message : String(err));
        }
      }) as any,
    );
  }

  return server;
}

async function main() {
  const tools = await resolveTools();

  // One factory serves both protocol eras; serveStdio pins an instance per
  // connection. The modern era is what carries input_required, so the
  // confirmation gate has a wire to travel on where the client supports it.
  serveStdio((ctx) => buildServer(tools, ctx.era));

  console.error(
    readOnly
      ? `plunk-mcp ${VERSION} ready on stdio — READ-ONLY, ${tools.length} tools registered ` +
          `(${allTools.length - registrableTools.length} mutating tools withheld)`
      : `plunk-mcp ${VERSION} ready on stdio (${tools.length} tools)`,
  );
  if (allowUnconfirmed) {
    console.error(
      "plunk-mcp: PLUNK_ALLOW_UNCONFIRMED_SENDS is set — sends and bulk deletes will NOT ask first.",
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
