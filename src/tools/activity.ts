import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

const ActivityQuery = z.object({
  type: z.string().optional().describe("Filter by activity type (e.g. 'email.sent', 'email.opened')."),
  page: z.number().int().optional(),
  limit: z.number().int().optional(),
}).passthrough();

export const activityTools: ToolDef[] = [
  {
    name: "plunk_get_activity",
    title: "Activity feed",
    description: describe({
      purpose:
        "Read the project activity feed: sends, opens, clicks, bounces and complaints as they happened, newest first.",
      notFor:
        "Aggregate numbers. For totals use plunk_get_activity_stats; for one campaign's performance use plunk_get_campaign_stats.",
      returns:
        "A page of individual activity records.",
      useWhen:
        "Investigating what actually happened to a specific contact or in a specific window, rather than how much happened overall.",
    }),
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
    title: "Activity totals",
    description: describe({
      purpose:
        "Aggregate counts across the activity feed — totals per activity type for the project.",
      notFor:
        "Per-campaign performance (plunk_get_campaign_stats) or a movement over time (plunk_get_analytics_timeseries).",
      returns:
        "Totals by activity type.",
      useWhen:
        "The user wants project-wide numbers rather than individual events.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/stats"),
  },
  {
    name: "plunk_get_recent_activity_count",
    title: "Recent activity count",
    description: describe({
      purpose:
        "A single cached number: how much activity the project has seen recently.",
      notFor:
        "Anything you intend to break down. It is one figure, cached for speed, with no dimensions to slice.",
      returns:
        "One count.",
      useWhen:
        "Answering whether anything is happening at all, cheaply, before deciding what to look at properly.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/recent-count"),
  },
  {
    name: "plunk_list_activity_types",
    title: "List activity types",
    description: describe({
      purpose:
        "List the activity types this Plunk instance records, which are the valid filter values for the activity feed.",
      notFor:
        "Event names you track yourself — those are plunk_list_event_names. These are delivery-level types like open and bounce.",
      returns:
        "The available activity type identifiers.",
      useWhen:
        "Before filtering plunk_get_activity, so the filter uses a type this instance actually records.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/types"),
  },
  {
    name: "plunk_list_upcoming_sends",
    title: "Upcoming sends",
    description: describe({
      purpose:
        "List mail that is scheduled but has not gone out yet, across campaigns and workflows.",
      notFor:
        "What has already been sent, which is plunk_get_activity.",
      returns:
        "Scheduled sends with their times.",
      useWhen:
        "Checking what is about to go out — worth doing before sending anything else, and before cancelling a campaign.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/activity/upcoming"),
  },
];
