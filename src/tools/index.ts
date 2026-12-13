import type { ToolDef } from "../types.js";
import { annotationsFor } from "../annotations.js";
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

const annotate = (tools: ToolDef[]): ToolDef[] =>
  tools.map((t) => ({ ...t, annotations: t.annotations ?? annotationsFor(t.name) }));

export const allTools: ToolDef[] = annotate([
  ...transactionalTools,
  ...contactTools,
  ...campaignTools,
  ...segmentTools,
  ...templateTools,
  ...workflowTools,
  ...eventTools,
  ...domainTools,
  ...activityTools,
  ...analyticsTools,
  ...uploadTools,
]);

/** Tools with no side effects — the only ones registered in read-only mode. */
export function filterReadOnly(tools: ToolDef[]): ToolDef[] {
  return tools.filter((t) => t.annotations?.readOnlyHint === true);
}
