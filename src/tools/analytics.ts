import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

/**
 * Every analytics endpoint takes the same window, so every tool does too.
 * Plunk defaults to the last 30 days, clamps anything longer than 90, and
 * returns the preceding period of equal length beside the current one, so
 * "compared with last month" never needs a second call.
 */
const Range = z.object({
  from: z
    .string()
    .optional()
    .describe("Start of the window, inclusive, as an ISO date or date-time. Default: 30 days before `to`."),
  to: z.string().optional().describe("End of the window, exclusive, as an ISO date or date-time. Default: now."),
  tz: z
    .string()
    .optional()
    .describe("IANA timezone the buckets and days are counted in, e.g. 'America/New_York'. Default: UTC."),
  stream: z
    .enum(["ALL", "TRANSACTIONAL", "CAMPAIGN", "WORKFLOW"])
    .optional()
    .describe("Which outbound mail to count. Default: ALL."),
});

const Leaderboard = Range.extend({
  kind: z
    .enum(["campaigns", "templates", "workflows"])
    .describe("What to rank. 'templates' groups transactional mail by template."),
});

const buildQS = (args: Record<string, unknown>) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(args)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const q = qs.toString();
  return q ? `?${q}` : "";
};

const RANGE_NOTE =
  "Windows longer than 90 days are clamped to the last 90. Rates are percentages of emails sent " +
  "in the window (click-to-open is of emails opened), and an email's opens and clicks count toward " +
  "the window it was sent in, whenever they arrive.";

export const analyticsTools: ToolDef[] = [
  {
    name: "plunk_get_analytics_overview",
    title: "Analytics overview",
    description: describe({
      purpose:
        "Headline email metrics for a window: sent, delivered, opened, clicked, bounced, complained and unsubscribed, with their rates, beside the previous window of equal length and split by stream.",
      notFor:
        "A trend inside the window (plunk_get_analytics_timeseries) or one campaign's numbers (plunk_get_campaign_stats).",
      returns: "`current` and `previous` metrics, and `streams` with one row each for transactional, campaign and workflow mail.",
      useWhen: "The user asks how email is doing overall, or how this month compares with last.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/overview${buildQS(args)}`),
  },
  {
    name: "plunk_get_analytics_timeseries",
    title: "Analytics over time",
    description: describe({
      purpose: "Email metrics bucketed over a window, so a trend can be read rather than a single total.",
      notFor: "A single total (plunk_get_analytics_overview) or a ranking (plunk_get_analytics_leaderboard).",
      returns:
        "`granularity` (hour for windows up to 2 days, otherwise day), `current` buckets of counts, and `previous` buckets lined up index for index.",
      useWhen: "The question is about direction: whether opens are rising, whether bounces spiked, what a given week looked like.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/timeseries${buildQS(args)}`),
  },
  {
    name: "plunk_get_analytics_leaderboard",
    title: "Analytics leaderboard",
    description: describe({
      purpose: "Rank campaigns, templates or workflows by volume sent in a window, each with its full set of metrics and rates.",
      notFor:
        "Listing campaigns (plunk_list_campaigns) or one campaign in depth (plunk_get_campaign_stats). This is a comparison.",
      returns: "Up to 50 rows with id, name, counts and rates; campaigns also carry when they were sent.",
      useWhen: "The user asks what performed best or worst, or wants campaigns or automations compared side by side.",
      note: RANGE_NOTE,
    }),
    schema: Leaderboard,
    handler: (args, plunk) => plunk.get(`/analytics/leaderboard${buildQS(args)}`),
  },
  {
    name: "plunk_get_deliverability",
    title: "Deliverability",
    description: describe({
      purpose: "Hard bounces, soft bounces and spam complaints for a window, and delivery, open, bounce and complaint rates per mailbox provider.",
      notFor: "DNS and sender authentication (plunk_get_domain_authentication), or one address's validity (plunk_verify_email).",
      returns: "`hardBounces`, `softBounces`, `complaints`, and `providers` with one row per recipient domain such as gmail.com.",
      useWhen: "Mail seems not to arrive, a provider is suspected of filtering, or the bounce or complaint rate needs explaining.",
      note: `Hard bounces suppress the contact; soft bounces may still deliver on retry. ${RANGE_NOTE}`,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/deliverability${buildQS(args)}`),
  },
  {
    name: "plunk_get_link_clicks",
    title: "Link clicks",
    description: describe({
      purpose: "Which links in sent mail were clicked in a window, with total clicks and unique clickers per URL.",
      notFor: "Click rates per campaign, which are in plunk_get_analytics_leaderboard.",
      returns: "`totalClicks` and `links`, each with url, clicks and uniqueClickers.",
      useWhen: "The user asks what people clicked, or which call to action worked.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/links${buildQS(args)}`),
  },
  {
    name: "plunk_get_engagement_heatmap",
    title: "Engagement by weekday and hour",
    description: describe({
      purpose: "First opens and first clicks by weekday and hour, in the timezone asked for.",
      notFor: "Volume over calendar time, which is plunk_get_analytics_timeseries.",
      returns: "`cells`, each with day (0 = Monday to 6 = Sunday), hour, opens and clicks.",
      useWhen: "Choosing when to schedule a campaign, or the user asks when their audience reads email. Pass `tz` as the audience's timezone.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/heatmap${buildQS(args)}`),
  },
  {
    name: "plunk_get_audience_growth",
    title: "Audience growth",
    description: describe({
      purpose: "How the contact list changed over a window: new contacts, unsubscribes and suppressions (hard bounces and complaints), bucketed over time.",
      notFor: "Browsing contacts (plunk_list_contacts) or one segment's size (plunk_get_segment).",
      returns: "Current totals of contacts and subscribed contacts, bucketed changes, and totals for this window and the previous one.",
      useWhen: "The user asks whether the list is growing, or where the unsubscribes came from.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/audience${buildQS(args)}`),
  },
  {
    name: "plunk_get_top_events",
    title: "Top events",
    description: describe({
      purpose: "Rank the project's own tracked events by how often they fired in a window, against the previous window.",
      notFor:
        "All-time counts per event name (plunk_get_event_stats) or the list of names in use (plunk_list_event_names). Plunk's own email.* and contact.* events are left out here.",
      returns: "`events`, each with name, count and previousCount.",
      useWhen: "Finding out what contacts actually do most, or which events are worth building a workflow around.",
      note: RANGE_NOTE,
    }),
    schema: Range,
    handler: (args, plunk) => plunk.get(`/analytics/events${buildQS(args)}`),
  },
];
