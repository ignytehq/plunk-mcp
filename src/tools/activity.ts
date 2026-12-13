import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

const ActivityQuery = z.object({
  types: z
    .array(z.string())
    .optional()
    .describe("Only these activity types, e.g. ['email.opened', 'email.bounced']. plunk_list_activity_types lists them."),
  contactId: z.string().optional().describe("Only one contact's activity."),
  startDate: z.string().optional().describe("ISO date-time. Default: 30 days ago."),
  endDate: z.string().optional().describe("ISO date-time. Default: now."),
  limit: z.number().int().min(1).max(100).optional().describe("Default 50."),
  cursor: z.string().optional().describe("From the previous page's response, to read the next page."),
});

const UpcomingQuery = z.object({
  limit: z.number().int().min(1).max(100).optional().describe("Default 50."),
  daysAhead: z.number().int().min(1).max(90).optional().describe("How far ahead to look. Default 30."),
});

const qs = (args: Record<string, unknown>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    q.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  const text = q.toString();
  return text ? `?${text}` : "";
};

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
    handler: (args, plunk) => plunk.get(`/activity${qs(args)}`),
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
        "List mail that is scheduled but has not gone out yet: scheduled campaigns, workflow steps waiting to run, and scheduled transactional emails.",
      notFor:
        "What has already been sent, which is plunk_get_activity.",
      returns:
        "Scheduled sends with their times. A scheduled transactional email is type `transactional.scheduled` with its id in `metadata.emailId`, for plunk_reschedule_email or plunk_cancel_email.",
      useWhen:
        "Checking what is about to go out — worth doing before sending anything else, and before cancelling a campaign or a scheduled email.",
    }),
    schema: UpcomingQuery,
    handler: (args, plunk) => plunk.get(`/activity/upcoming${qs(args)}`),
  },
];
