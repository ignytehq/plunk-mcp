import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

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

const BulkDelete = z.object({
  ids: z.array(z.guid()).min(1).max(1000).describe("Campaign UUIDs to delete (up to 1000). Only draft campaigns can be bulk-deleted."),
});

const ListQuery = z.object({
  status: z.enum(["DRAFT", "SCHEDULED", "SENDING", "SENT", "CANCELLED"]).optional(),
  page: z.number().int().optional(),
  pageSize: z.number().int().optional(),
});

export const campaignTools: ToolDef[] = [
  {
    name: "plunk_list_campaigns",
    description: "List campaigns with optional status filter and pagination.",
    schema: ListQuery,
    handler: (args, plunk) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) if (v !== undefined) qs.set(k, String(v));
      const q = qs.toString();
      return plunk.get(`/campaigns${q ? `?${q}` : ""}`);
    },
  },
  {
    name: "plunk_get_campaign",
    description: "Get a campaign by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/campaigns/${enc(id)}`),
  },
  {
    name: "plunk_create_campaign",
    description: "Create a new campaign (status: DRAFT).",
    schema: Create,
    handler: (args, plunk) => plunk.post("/campaigns", args),
  },
  {
    name: "plunk_update_campaign",
    description: "Replace a campaign's editable fields.",
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.put(`/campaigns/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_campaign",
    description: "Delete a campaign.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/campaigns/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_campaign",
    description: "Duplicate a campaign as a new DRAFT.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_campaigns",
    description: "Delete up to 1000 draft campaigns in a single atomic call (Plunk v0.12+). Only draft campaigns are eligible; ownership + draft check + delete run in one Prisma transaction.",
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/campaigns/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_send_campaign",
    description: "Send (or schedule) a campaign.",
    schema: Send,
    handler: ({ id, ...body }, plunk) => plunk.post(`/campaigns/${enc(id)}/send`, body),
  },
  {
    name: "plunk_cancel_campaign",
    description: "Cancel a scheduled or in-progress campaign.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/campaigns/${enc(id)}/cancel`),
  },
  {
    name: "plunk_test_campaign",
    description: "Send a test version of the campaign to a single address.",
    schema: Test,
    handler: ({ id, ...body }, plunk) => plunk.post(`/campaigns/${enc(id)}/test`, body),
  },
  {
    name: "plunk_get_campaign_stats",
    description: "Get send/open/click/bounce stats for a campaign.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/campaigns/${enc(id)}/stats`),
  },
];
