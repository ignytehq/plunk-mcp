#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { ConfigError, loadConfig } from "./config.js";
import { ProjectRegistry } from "./projects.js";
import { VERSION, buildServer } from "./server.js";
import { allTools, filterReadOnly } from "./tools/index.js";

function die(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  let config;
  try {
    config = loadConfig(process.env, process.argv.slice(2));
  } catch (err) {
    if (err instanceof ConfigError) die(err.message);
    throw err;
  }
  for (const warning of config.warnings) {
    console.error(`plunk-mcp: ${warning}`);
  }

  const registry = new ProjectRegistry(config);
  await registry.describeProjects();

  // Read-only mode is enforced by never registering the tool, not by refusing it
  // at call time: a tool absent from tools/list cannot be invoked even by name.
  // The gate reads annotations.readOnlyHint, and annotationsFor() defaults to
  // destructive, so an unclassified tool is excluded rather than leaked.
  const tools = config.readOnly ? filterReadOnly(allTools) : allTools;

  // One factory serves both protocol eras; serveStdio pins an instance per
  // connection. The modern era is what carries input_required, so the
  // confirmation gate has a wire to travel on where the client supports it.
  serveStdio((ctx) =>
    buildServer({ registry, tools, era: ctx.era, allowUnconfirmed: config.allowUnconfirmed }),
  );

  const scope = registry.multi ? `, ${registry.projects.length} projects: ${registry.choices()}` : "";
  console.error(
    config.readOnly
      ? `plunk-mcp ${VERSION} ready on stdio — READ-ONLY, ${tools.length} tools ` +
          `(${allTools.length - tools.length} mutating tools withheld)${scope}`
      : `plunk-mcp ${VERSION} ready on stdio (${tools.length} tools${scope})`,
  );
  if (config.allowUnconfirmed) {
    console.error("plunk-mcp: PLUNK_ALLOW_UNCONFIRMED_SENDS is set — sends and bulk deletes will NOT ask first.");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
