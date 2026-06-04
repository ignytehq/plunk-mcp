#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { zodToJsonSchema } from "zod-to-json-schema";
import { PlunkClient } from "./plunk.js";
import { allTools, detectCapabilities, filterToolsByCapability } from "./tools/index.js";

const apiKey = process.env.PLUNK_API_KEY;
const apiUrl = process.env.PLUNK_API_URL;
const publicKey = process.env.PLUNK_PUBLIC_KEY;

if (!apiKey) {
  console.error("PLUNK_API_KEY environment variable is required");
  process.exit(1);
}

const plunk = new PlunkClient(apiKey, apiUrl, publicKey);

// Detect capabilities once at startup. Tools whose endpoint family doesn't
// exist on this Plunk instance are hidden so Claude only sees what works.
const skipDetection = process.env.PLUNK_SKIP_CAPABILITY_DETECTION === "true";
let availableTools = allTools;
const detectionPromise: Promise<void> = skipDetection
  ? Promise.resolve()
  : detectCapabilities(plunk)
      .then((caps) => {
        availableTools = filterToolsByCapability(allTools, caps);
        const hidden = allTools.length - availableTools.length;
        if (hidden > 0) {
          console.error(
            `plunk-mcp: ${availableTools.length}/${allTools.length} tools available on this instance ` +
              `(${hidden} hidden — capabilities not present). Detected: ${[...caps].sort().join(", ")}`,
          );
        }
      })
      .catch((err) => {
        console.error("plunk-mcp: capability detection failed, exposing all tools:", err);
      });

const server = new Server(
  { name: "plunk-mcp", version: "1.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  await detectionPromise;
  return {
    tools: availableTools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: zodToJsonSchema(t.schema, { target: "openApi3", $refStrategy: "none" }) as any,
    })),
  };
});

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  await detectionPromise;
  const tool = availableTools.find((t) => t.name === req.params.name);
  if (!tool) {
    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${req.params.name}` }],
    };
  }
  try {
    const args = tool.schema.parse(req.params.arguments ?? {});
    const result = await tool.handler(args, plunk);
    return {
      content: [
        {
          type: "text",
          text: typeof result === "string" ? result : JSON.stringify(result, null, 2),
        },
      ],
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      isError: true,
      content: [{ type: "text", text: message }],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`plunk-mcp ready on stdio (${allTools.length} tools)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
