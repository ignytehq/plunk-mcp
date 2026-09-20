import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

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
    title: "Analytics over time",
    description: describe({
      purpose:
        "Email metrics bucketed over a time range, so a trend can be read rather than a single total.",
      notFor:
        "One campaign's numbers (plunk_get_campaign_stats) or a ranking (plunk_get_top_campaigns). This is the shape of a movement over time.",
      returns:
        "Time-bucketed metric series.",
      useWhen:
        "The question is about direction — whether opens are rising, whether bounces spiked, what a given week looked like.",
    }),
    schema: Query,
    handler: (args, plunk) => plunk.get(`/analytics/timeseries${buildQS(args)}`),
  },
  {
    name: "plunk_get_top_campaigns",
    title: "Top campaigns",
    description: describe({
      purpose:
        "Rank campaigns by performance across a period.",
      notFor:
        "A full list of campaigns (plunk_list_campaigns) or one campaign in depth (plunk_get_campaign_stats). This is a leaderboard.",
      returns:
        "Campaigns ordered by performance.",
      useWhen:
        "The user asks what worked best, or you need the strongest performers without fetching every campaign.",
    }),
    schema: Limit,
    handler: (args, plunk) => plunk.get(`/analytics/top-campaigns${buildQS(args)}`),
  },
  {
    name: "plunk_get_campaign_breakdown",
    title: "Campaign breakdown",
    description: describe({
      purpose:
        "Comparative campaign statistics across the project, broken down for analysis.",
      notFor:
        "A single campaign's headline numbers — plunk_get_campaign_stats is the direct answer for that.",
      returns:
        "Per-campaign statistics across the selected range.",
      useWhen:
        "Comparing campaigns against each other rather than reading one in isolation.",
    }),
    schema: Query,
    handler: (args, plunk) => plunk.get(`/analytics/campaign-stats${buildQS(args)}`),
  },
  {
    name: "plunk_get_top_events",
    title: "Top events",
    description: describe({
      purpose:
        "Rank tracked events by how often they fired across a period.",
      notFor:
        "One event's detail (plunk_get_event_stats) or the list of event names that exist (plunk_list_event_names).",
      returns:
        "Events ordered by volume.",
      useWhen:
        "Finding out what your contacts actually do most, or which events are worth building a workflow around.",
    }),
    schema: Limit,
    handler: (args, plunk) => plunk.get(`/analytics/top-events${buildQS(args)}`),
  },
];
