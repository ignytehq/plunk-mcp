import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";
import { withoutBodies } from "../lists.js";

const Id = z.object({ id: z.string().describe("Campaign UUID") });

// Recursive via a getter rather than z.lazy: zod 4 emits this as a proper
// $ref/$defs JSON Schema, where the lazy form collapsed to `any` in tools/list
// and left the model with no structure for the most complex input we expose.
const filterCondition = z.object({
  logic: z.enum(["AND", "OR"]),
  groups: z.array(z.object({
    filters: z.array(z.record(z.string(), z.any())),
    get conditions() {
      return filterCondition.optional();
    },
  })),
});

const Create = z.object({
  name: z.string(),
  description: z.string().optional(),
  subject: z.string(),
  body: z.string().describe("HTML body"),
  from: z.string().describe("Sender email — must be on a verified domain."),
  fromName: z.string().nullish(),
  replyTo: z.string().nullish(),
  type: z.enum(["TRANSACTIONAL", "MARKETING", "HEADLESS"]).optional(),
  audienceType: z.enum(["ALL", "SEGMENT", "FILTERED"]).describe("ALL = whole subscribed list, SEGMENT = a segment, FILTERED = ad-hoc filter."),
  audienceCondition: filterCondition.optional().describe("Required when audienceType is FILTERED."),
  segmentId: z.guid().optional().describe("Required when audienceType is SEGMENT."),
});

const Update = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  subject: z.string().optional(),
  body: z.string().optional(),
  from: z.string().optional(),
  fromName: z.string().nullish(),
  replyTo: z.string().nullish(),
  type: z.enum(["TRANSACTIONAL", "MARKETING", "HEADLESS"]).optional(),
  audienceType: z.enum(["ALL", "SEGMENT", "FILTERED"]).optional(),
  audienceCondition: filterCondition.optional(),
  segmentId: z.string().optional(),
});

const Send = z.object({
  id: z.string(),
  scheduledFor: z.string().optional().describe("ISO timestamp; omit to send immediately."),
});

const Test = z.object({
  id: z.string(),
  email: z.string().describe("Where to send the test message."),
});

const Recipients = z.object({
  id: z.string().describe("Campaign UUID."),
  type: z.enum(["bounced", "complained", "unsubscribed"]).optional().describe(
    "Which recipients to list. Defaults to bounced.",
  ),
  limit: z.number().int().min(1).max(100).optional().describe("Per page, max 100."),
  cursor: z.string().optional().describe("Cursor from a previous page."),
});

const BulkArchive = z.object({
  ids: z.array(z.guid()).min(1).max(1000).describe("Campaign UUIDs (up to 1000)."),
  archived: z.boolean().describe("true archives, false restores."),
});

const BulkDelete = z.object({
  ids: z.array(z.guid()).min(1).max(1000).describe("Campaign UUIDs to delete (up to 1000). Only draft campaigns can be bulk-deleted."),
});

const ListQuery = z.object({
  status: z.enum(["DRAFT", "SCHEDULED", "SENDING", "SENT", "CANCELLED"]).optional(),
  search: z.string().optional().describe("Filter by name or subject."),
  archived: z.boolean().optional().describe(
    "true lists archived campaigns instead of the default list.",
  ),
  page: z.number().int().min(1).optional().describe("Default 1."),
  pageSize: z.number().int().min(1).max(100).optional().describe("Default 20."),
  sort: z.enum(["name", "createdAt", "updatedAt", "status"]).optional().describe("Default: newest first."),
  dir: z.enum(["asc", "desc"]).optional(),
});

export const campaignTools: ToolDef[] = [
  {
    name: "plunk_list_campaigns",
    title: "List campaigns",
    description: describe({
      purpose:
        "List campaigns with their status — draft, scheduled, sending or sent.",
      notFor:
        "Performance figures. This tells you a campaign exists and what state it is in; plunk_get_campaign_stats tells you how it did.",
      returns:
        "A page of campaigns with ids, names, subjects and statuses.",
      useWhen:
        "You need a campaign id, or the user asks what campaigns exist or what is scheduled.",
      note:
        "Archived campaigns are hidden by default; pass archived true to see them.",
    }),
    schema: ListQuery,
    handler: async (args, plunk) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) if (v !== undefined) qs.set(k, String(v));
      const q = qs.toString();
      return withoutBodies(await plunk.get(`/campaigns${q ? `?${q}` : ""}`), "plunk_get_campaign");
    },
  },
  {
    name: "plunk_get_campaign",
    title: "Get campaign",
    description: describe({
      purpose:
        "Fetch one campaign in full: subject, body, sender, audience configuration and status.",
      notFor:
        "How it performed after sending — that is plunk_get_campaign_stats.",
      returns:
        "The complete campaign record, including its audience configuration.",
      useWhen:
        "Reviewing a draft before sending, or checking who a campaign is configured to reach.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/campaigns/${enc(id)}`),
  },
  {
    name: "plunk_create_campaign",
    title: "Create campaign",
    description: describe({
      purpose:
        "Create a campaign as a draft. It is never sent by this call.",
      notFor:
        "A one-off message to specific people — that is plunk_send_transactional. A campaign targets an audience.",
      returns:
        "The created draft including its id.",
      useWhen:
        "Composing a newsletter or announcement for a list, segment or filtered audience.",
      note:
        "audienceType ALL reaches every subscribed contact; SEGMENT needs segmentId; FILTERED takes an inline audienceCondition. Sending is a separate, confirmed step.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/campaigns", args),
  },
  {
    name: "plunk_update_campaign",
    title: "Update campaign",
    description: describe({
      purpose:
        "Replace a draft campaign's fields — subject, body, sender or audience.",
      notFor:
        "A campaign that has already gone out. Sent mail cannot be edited; duplicate it instead with plunk_duplicate_campaign.",
      returns:
        "The updated campaign.",
      useWhen:
        "Revising a draft before it is sent.",
    }),
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.put(`/campaigns/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_campaign",
    title: "Delete campaign",
    description: describe({
      purpose:
        "Permanently delete one campaign and its record.",
      notFor:
        "Stopping a campaign that is scheduled or in flight — use plunk_cancel_campaign, which halts the send and keeps the history.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "A draft is genuinely unwanted. Deleting a sent campaign also discards its performance history.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/campaigns/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_campaign",
    title: "Duplicate campaign",
    description: describe({
      purpose:
        "Copy a campaign into a new draft, content and audience settings included.",
      notFor:
        "Sending the same campaign again to the same people — that is usually not what is wanted, and the copy is a fresh draft either way.",
      returns:
        "The new draft including its own id.",
      useWhen:
        "Basing a new send on one that worked, or recovering an editable version of something already sent.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_campaigns",
    title: "Bulk delete campaigns",
    description: describe({
      purpose:
        "Permanently delete up to 1000 draft campaigns in one atomic call.",
      notFor:
        "A single campaign (plunk_delete_campaign), or stopping a send (plunk_cancel_campaign).",
      returns:
        "The outcome of the batch.",
      useWhen:
        "Clearing out accumulated drafts.",
      note:
        "Only draft campaigns can be bulk-deleted. Asks for confirmation before running.",
    }),
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/campaigns/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_archive_campaign",
    title: "Archive campaign",
    description: describe({
      purpose:
        "Hide a campaign from the default list while keeping it and all its performance history intact.",
      notFor:
        "Getting rid of one for good, which is plunk_delete_campaign and discards the history with it.",
      returns: "The archived campaign.",
      useWhen:
        "Tidying up finished or abandoned campaigns without losing the record of how they did.",
      note:
        "Fully reversible with plunk_unarchive_campaign. Scheduled and sending campaigns cannot be archived, since they still need attention.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/archive`),
  },
  {
    name: "plunk_unarchive_campaign",
    title: "Restore campaign",
    description: describe({
      purpose: "Bring an archived campaign back into the default list.",
      notFor:
        "Recovering a deleted campaign. Deletion is permanent; only archiving can be undone.",
      returns: "The restored campaign.",
      useWhen: "An archived campaign is needed again, to review or to duplicate.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/unarchive`),
  },
  {
    name: "plunk_bulk_archive_campaigns",
    title: "Bulk archive campaigns",
    description: describe({
      purpose: "Archive or restore up to 1000 campaigns in one call.",
      notFor:
        "Deleting them, which is plunk_bulk_delete_campaigns and cannot be undone.",
      returns: "The outcome of the batch.",
      useWhen: "Clearing a backlog of finished campaigns out of the way in bulk.",
      note:
        "Reversible: pass archived false to restore. No confirmation is asked because nothing is lost.",
    }),
    schema: BulkArchive,
    handler: (args, plunk) => plunk.post(`/campaigns/bulk-update`, args),
  },
  {
    name: "plunk_list_campaign_recipients",
    title: "Campaign bounces and complaints",
    description: describe({
      purpose:
        "List the individual recipients whose mail bounced, who marked a campaign as spam, or who unsubscribed from it.",
      notFor:
        "The totals, which are in plunk_get_campaign_stats. This names the actual addresses behind those numbers.",
      returns: "A page of recipients with a cursor for the next page.",
      useWhen:
        "A campaign shows a worrying bounce or complaint rate and you need to see who, so the addresses can be cleaned up.",
      note:
        "Capped at 100 per page. Repeated bounces and complaints are what damage a sending domain's reputation, so act on these rather than just reading them.",
    }),
    schema: Recipients,
    handler: ({ id, ...q }, plunk) => {
      const qs = new URLSearchParams();
      if (q.type) qs.set("type", q.type);
      if (q.limit) qs.set("limit", String(q.limit));
      if (q.cursor) qs.set("cursor", q.cursor);
      const s = qs.toString();
      return plunk.get(`/campaigns/${enc(id)}/recipients${s ? `?${s}` : ""}`);
    },
  },
  {
    name: "plunk_send_campaign",
    title: "Send campaign",
    description: describe({
      purpose:
        "Send a campaign to its configured audience, immediately or at a scheduled time.",
      notFor:
        "Checking how it will look — plunk_test_campaign sends one copy to a project member without touching the audience.",
      returns:
        "Confirmation that the send has started or been scheduled.",
      useWhen:
        "The draft is final, the audience is right, and the mail should actually go out.",
      note:
        "Irreversible once sending begins. Asks for confirmation first, stating the real recipient count. Send a test first if the content has not been seen.",
    }),
    schema: Send,
    handler: ({ id, ...body }, plunk) => plunk.post(`/campaigns/${enc(id)}/send`, body),
  },
  {
    name: "plunk_cancel_campaign",
    title: "Cancel campaign",
    description: describe({
      purpose:
        "Stop a scheduled or in-flight campaign. Mail already delivered cannot be recalled.",
      notFor:
        "Removing the campaign entirely, which is plunk_delete_campaign.",
      returns:
        "Confirmation of the cancellation.",
      useWhen:
        "A send was started in error, or a scheduled send should no longer happen.",
      note:
        "Only stops recipients not yet reached; delivered mail cannot be recalled. If nothing had gone out yet, the campaign returns to an editable draft. Once any mail has gone out it stays CANCELLED and cannot be resumed; duplicate it to send again.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/cancel`),
  },
  {
    name: "plunk_test_campaign",
    title: "Test campaign",
    description: describe({
      purpose:
        "Send one copy of a campaign to a project member, so the rendered result can be checked.",
      notFor:
        "The real send, which is plunk_send_campaign. This reaches one mailbox, not the audience.",
      returns:
        "Confirmation that the test was sent.",
      useWhen:
        "Always, before plunk_send_campaign, when nobody has seen the rendered email yet.",
    }),
    schema: Test,
    handler: ({ id, ...body }, plunk) => plunk.post(`/campaigns/${enc(id)}/test`, body),
  },
  {
    name: "plunk_get_campaign_stats",
    title: "Campaign stats",
    description: describe({
      purpose:
        "Delivery and engagement figures for one campaign: sends, opens, clicks, bounces and complaints.",
      notFor:
        "A campaign's content or audience settings (plunk_get_campaign), or a comparison across campaigns (plunk_get_analytics_leaderboard).",
      returns:
        "Counts and rates for this campaign.",
      useWhen:
        "The user asks how a specific campaign performed.",
      note:
        "For the actual addresses behind the bounce and complaint counts, use plunk_list_campaign_recipients.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/campaigns/${enc(id)}/stats`),
  },
];
