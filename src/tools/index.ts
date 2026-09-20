import type { ToolDef } from "../types.js";
import { annotationsFor } from "../annotations.js";
import type { PlunkClient } from "../plunk.js";
import { transactionalTools } from "./transactional.js";
import { contactTools } from "./contacts.js";
import { campaignTools } from "./campaigns.js";
import { segmentTools } from "./segments.js";
import { templateTools } from "./templates.js";
import { workflowTools } from "./workflows.js";
import { eventTools } from "./events.js";
import { domainTools } from "./domains.js";
import { activityTools } from "./activity.js";
import { analyticsTools } from "./analytics.js";
import { uploadTools } from "./uploads.js";

type Capability = NonNullable<ToolDef["capability"]>;

// File-level default — overridden by per-tool capability if set.
const tag = (tools: ToolDef[], cap: Capability): ToolDef[] =>
  tools.map((t) => ({ ...t, capability: t.capability ?? cap }));

const annotate = (tools: ToolDef[]): ToolDef[] =>
  tools.map((t) => ({ ...t, annotations: t.annotations ?? annotationsFor(t.name) }));

export const allTools: ToolDef[] = annotate([
  ...tag(transactionalTools, "core"),
  ...tag(contactTools, "core"),
  ...tag(campaignTools, "campaigns"),
  ...tag(segmentTools, "segments"),
  ...tag(templateTools, "templates"),
  ...tag(workflowTools, "workflows"),
  ...tag(eventTools, "events_read"),
  ...tag(domainTools, "domains"),
  ...tag(activityTools, "activity"),
  ...tag(analyticsTools, "analytics"),
  ...tag(uploadTools, "uploads"),
]);

/** Tools with no side effects — the only ones registered in read-only mode. */
export function filterReadOnly(tools: ToolDef[]): ToolDef[] {
  return tools.filter((t) => t.annotations?.readOnlyHint === true);
}

/**
 * Probe paths used to detect which capability families exist on the current
 * Plunk instance. Targets useplunk/plunk; older releases of that codebase
 * may be missing newer endpoints, so we hide tools whose family 404s.
 */
const CAPABILITY_PROBES: Record<Capability, string | null> = {
  core: null, // always assumed available
  campaigns: "/campaigns",
  templates: "/templates",
  segments: "/segments",
  workflows: "/workflows",
  events_read: "/events",
  domains: "/activity/types", // /domains list requires a projectId; use a sibling resource as proxy
  activity: "/activity/types",
  analytics: "/analytics/top-events",
  uploads: null, // POST-only, can't safely probe
  contacts_bulk: "/contacts/lookup", // POST endpoint — see probe logic
  contacts_fields: "/contacts/fields",
  verify: null, // POST-only, can't safely probe
};

export async function detectCapabilities(plunk: PlunkClient): Promise<Set<Capability>> {
  const found = new Set<Capability>(["core"]);
  // Always assume POST-only endpoints exist if their family is otherwise
  // detectable; for verify and uploads we just trust them by default.
  found.add("verify");
  found.add("uploads");

  const checks = (Object.entries(CAPABILITY_PROBES) as [Capability, string | null][])
    .filter(([, path]) => path !== null)
    .map(async ([cap, path]) => {
      try {
        // POST endpoints (lookup) probe with HEAD-style: send empty body and
        // accept any non-404 (likely 400 validation error) as "exists".
        const isPost = cap === "contacts_bulk";
        if (isPost) {
          await plunk.post(path!, {});
          found.add(cap);
        } else {
          await plunk.get(path!);
          found.add(cap);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Non-404 errors (auth, validation, 500) still mean the route exists.
        if (!/\b404\b/.test(msg)) {
          found.add(cap);
        }
      }
    });

  await Promise.all(checks);
  return found;
}

export function filterToolsByCapability(
  tools: ToolDef[],
  capabilities: Set<Capability>,
): ToolDef[] {
  return tools.filter((t) => capabilities.has(t.capability ?? "core"));
}
