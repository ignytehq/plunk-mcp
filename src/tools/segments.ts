import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

const Id = z.object({ id: z.string().describe("Segment UUID") });

const Operator = z.enum([
  "equals", "notEquals", "contains", "notContains",
  "greaterThan", "lessThan", "greaterThanOrEqual", "lessThanOrEqual",
  "exists", "notExists",
  "within", "olderThan",
  "triggered", "triggeredWithin", "triggeredOlderThan",
  "notTriggered", "notTriggeredWithin",
  "memberOfSegment", "notMemberOfSegment",
]);

const Filter = z.object({
  field: z.string(),
  operator: Operator,
  value: z.any().optional(),
  unit: z.enum(["days", "hours", "minutes"]).optional(),
});

// Recursive via a getter rather than z.lazy: zod 4 emits this as a proper
// $ref/$defs JSON Schema, where the lazy form collapsed to `any` in tools/list
// and left the model with no structure for the most complex input we expose.
const FilterCondition = z.object({
  logic: z.enum(["AND", "OR"]),
  groups: z.array(z.object({
    filters: z.array(Filter),
    get conditions() {
      return FilterCondition.optional();
    },
  })).min(1),
});

const Create = z.object({
  name: z.string(),
  description: z.string().optional(),
  type: z.enum(["DYNAMIC", "STATIC"]).optional().describe("DYNAMIC: auto-recomputed via condition. STATIC: manual member list."),
  condition: FilterCondition.optional().describe("Required for DYNAMIC segments."),
  trackMembership: z.boolean().optional(),
});

const Update = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  type: z.enum(["DYNAMIC", "STATIC"]).optional(),
  condition: FilterCondition.optional(),
  trackMembership: z.boolean().optional(),
});

const Members = z.object({
  id: z.string().describe("Segment UUID"),
  emails: z.array(z.string()).min(1).max(500).describe("Up to 500 emails to add/remove"),
  createMissing: z.boolean().optional().describe("Create contacts that don't yet exist."),
  subscribed: z.boolean().optional(),
});

export const segmentTools: ToolDef[] = [
  {
    name: "plunk_list_segments",
    description: "List all segments in the project.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/segments"),
  },
  {
    name: "plunk_get_segment",
    description: "Get a segment by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/segments/${enc(id)}`),
  },
  {
    name: "plunk_list_segment_contacts",
    description: "List contacts that are members of a segment.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/segments/${enc(id)}/contacts`),
  },
  {
    name: "plunk_create_segment",
    description: "Create a new segment. DYNAMIC segments auto-recompute via the condition; STATIC segments hold a manual member list.",
    schema: Create,
    handler: (args, plunk) => plunk.post("/segments", args),
  },
  {
    name: "plunk_update_segment",
    description: "Update segment fields.",
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/segments/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_segment",
    description: "Delete a segment.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/segments/${enc(id)}`),
  },
  {
    name: "plunk_add_segment_members",
    description: "Add contacts to a STATIC segment by email (up to 500).",
    schema: Members,
    handler: ({ id, ...body }, plunk) => plunk.post(`/segments/${enc(id)}/members`, body),
  },
  {
    name: "plunk_remove_segment_members",
    description: "Remove contacts from a STATIC segment by email.",
    schema: Members,
    handler: ({ id, ...body }, plunk) => plunk.delete(`/segments/${enc(id)}/members`, body),
  },
  {
    name: "plunk_compute_segment",
    description: "Force a full recompute of segment membership (DYNAMIC segments).",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/segments/${enc(id)}/compute`),
  },
  {
    name: "plunk_refresh_segment_count",
    description: "Quickly refresh the cached member count without a full recompute.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/segments/${enc(id)}/refresh`),
  },
];
