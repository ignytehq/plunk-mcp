import { z } from "zod";
import type { ToolDef } from "../types.js";

const ActivityQuery = z.object({
  type: z.string().optional().describe("Filter by activity type (e.g. 'email.sent', 'email.opened')."),
  page: z.number().int().optional(),
  limit: z.number().int().optional(),
}).passthrough();

export const activityTools: ToolDef[] = [
  {
    name: "plunk_get_activity",
    description: "Recent activity feed (sends, opens, clicks, bounces, etc.).",
    schema: ActivityQuery,
    handler: (args, plunk) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) if (v !== undefined) qs.set(k, String(v));
      const q = qs.toString();
      return plunk.get(`/activity${q ? `?${q}` : ""}`);
    },
  },
  {
    name: "plunk_get_activity_stats",
    description: "Aggregated activity counts (sends, opens, etc.).",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/stats"),
  },
  {
    name: "plunk_get_recent_activity_count",
    description: "Quick count of activity events in a recent window.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/recent-count"),
  },
  {
    name: "plunk_list_activity_types",
    description: "List the activity event types this project has recorded.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/types"),
  },
  {
    name: "plunk_list_upcoming_sends",
    description: "List campaigns scheduled to send in the future.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/upcoming"),
  },
];
