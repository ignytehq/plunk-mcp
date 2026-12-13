import {
  McpServer,
  acceptedContent,
  inputRequired,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { confirmationFor } from "./confirmations.js";
import type { Project, ProjectRegistry } from "./projects.js";
import type { ToolDef } from "./types.js";

export const VERSION = "3.0.0";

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

export type ServerOptions = {
  registry: ProjectRegistry;
  tools: ToolDef[];
  era: "legacy" | "modern";
  allowUnconfirmed: boolean;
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
    // Already answered on a previous round. Anything short of an explicit true
    // — declined, cancelled, or malformed — stops here rather than re-asking,
    // so a refusal cannot be ground down by repetition.
    const answer = acceptedContent(responses, key, ConfirmResponse);
    return answer?.confirm === true ? undefined : refusal("Not confirmed — nothing was sent or deleted.");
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
    });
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

/** One MCP server instance. Transports build one per connection (stdio) or per request (HTTP). */
export function buildServer(opts: ServerOptions): McpServer {
  const server = new McpServer({ name: "plunk-mcp", version: VERSION }, { capabilities: { tools: {} } });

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
        try {
          const result = await base.handler(args, project.client);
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
