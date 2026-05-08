import { z } from "zod";
import type { ToolDef } from "../types.js";

const Query = z.object({
  from: z.string().optional().describe("ISO date — start of window."),
  to: z.string().optional().describe("ISO date — end of window."),
  interval: z.enum(["hour", "day", "week", "month"]).optional(),
}).passthrough();

const Limit = z.object({
  limit: z.number().int().optional(),
}).passthrough();

const buildQS = (args: Record<string, unknown>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) if (v !== undefined) qs.set(k, String(v));
  const q = qs.toString();
  return q ? `?${q}` : "";
};

export const analyticsTools: ToolDef[] = [
  {
    name: "plunk_get_analytics_timeseries",
    description: "Time-series email metrics (sent/opened/clicked/bounced) over a window.",
    schema: Query,
    handler: (args, plunk) => plunk.get(`/analytics/timeseries${buildQS(args)}`),
  },
  {
    name: "plunk_get_top_campaigns",
    description: "Best-performing campaigns by open/click rate.",
    schema: Limit,
    handler: (args, plunk) => plunk.get(`/analytics/top-campaigns${buildQS(args)}`),
  },
  {
    name: "plunk_get_campaign_breakdown",
    description: "Per-campaign performance breakdown.",
    schema: Query,
    handler: (args, plunk) => plunk.get(`/analytics/campaign-stats${buildQS(args)}`),
  },
  {
    name: "plunk_get_top_events",
    description: "Most frequently-tracked event names.",
    schema: Limit,
    handler: (args, plunk) => plunk.get(`/analytics/top-events${buildQS(args)}`),
  },
];
