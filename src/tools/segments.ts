import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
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
    title: "List segments",
    description: describe({
      purpose:
        "List saved audience segments with their names, types and current sizes.",
      notFor:
        "The contacts inside a segment — that is plunk_list_segment_contacts. This returns the segments themselves.",
      returns:
        "All segments with ids, types, conditions and counts.",
      useWhen:
        "You need a segment id for a campaign, or the user asks what audiences exist and how big they are.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/segments"),
  },
  {
    name: "plunk_get_segment",
    title: "Get segment",
    description: describe({
      purpose:
        "Fetch one segment in full, including its filter condition tree.",
      notFor:
        "Its members, which is plunk_list_segment_contacts.",
      returns:
        "The complete segment record with its condition.",
      useWhen:
        "Working out why a segment matches who it matches, before editing its filter.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/segments/${enc(id)}`),
  },
  {
    name: "plunk_list_segment_contacts",
    title: "List segment members",
    description: describe({
      purpose:
        "List the contacts currently in a segment.",
      notFor:
        "The segment's definition, which is plunk_get_segment.",
      returns:
        "The contacts in this segment.",
      useWhen:
        "Checking who a campaign would actually reach before sending to this segment.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/segments/${enc(id)}/contacts`),
  },
  {
    name: "plunk_create_segment",
    title: "Create segment",
    description: describe({
      purpose:
        "Create a reusable audience. A DYNAMIC segment re-evaluates its filter continuously, so contacts join and leave on their own; a STATIC one holds a membership you manage by hand.",
      notFor:
        "A one-off audience for a single campaign — plunk_create_campaign accepts an inline filter via audienceType FILTERED, with no segment to maintain afterwards.",
      returns:
        "The created segment including its id.",
      useWhen:
        "The same audience will be reused, or the user wants to see it in the dashboard.",
      note:
        "DYNAMIC requires a condition. trackMembership emits entry and exit events that workflows can trigger on.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/segments", args),
  },
  {
    name: "plunk_update_segment",
    title: "Update segment",
    description: describe({
      purpose:
        "Change a segment's name, description or filter condition.",
      notFor:
        "Adding or removing individual people from a STATIC segment — use plunk_add_segment_members and plunk_remove_segment_members.",
      returns:
        "The updated segment.",
      useWhen:
        "Refining who a dynamic segment should match.",
      note:
        "Changing the condition of a DYNAMIC segment changes who is in it, which changes who any campaign targeting it will reach.",
    }),
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/segments/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_segment",
    title: "Delete segment",
    description: describe({
      purpose:
        "Permanently delete a segment. The contacts themselves are untouched.",
      notFor:
        "Removing people from the segment while keeping it, which is plunk_remove_segment_members.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "A segment is no longer needed. Campaigns configured to target it will lose their audience.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/segments/${enc(id)}`),
  },
  {
    name: "plunk_add_segment_members",
    title: "Add segment members",
    description: describe({
      purpose:
        "Add contacts to a STATIC segment by email address, optionally creating any that do not exist yet.",
      notFor:
        "A DYNAMIC segment, whose membership is decided by its filter — edit the condition with plunk_update_segment instead.",
      returns:
        "The result of the membership change.",
      useWhen:
        "Hand-curating an audience, or importing a list someone supplied.",
      note:
        "Up to 500 emails per call. createMissing decides whether unknown addresses become new contacts.",
    }),
    schema: Members,
    handler: ({ id, ...body }, plunk) => plunk.post(`/segments/${enc(id)}/members`, body),
  },
  {
    name: "plunk_remove_segment_members",
    title: "Remove segment members",
    description: describe({
      purpose:
        "Remove contacts from a STATIC segment. The contacts themselves are not deleted.",
      notFor:
        "Deleting contacts (plunk_delete_contact) or unsubscribing them (plunk_unsubscribe_contact). This only changes membership.",
      returns:
        "The result of the membership change.",
      useWhen:
        "Pruning a hand-curated audience.",
      note:
        "Up to 500 emails per call.",
    }),
    schema: Members,
    handler: ({ id, ...body }, plunk) => plunk.delete(`/segments/${enc(id)}/members`, body),
  },
  {
    name: "plunk_compute_segment",
    title: "Recompute segment",
    description: describe({
      purpose:
        "Force a DYNAMIC segment to re-evaluate its filter now rather than waiting for its normal refresh.",
      notFor:
        "Refreshing only the displayed count, which is the cheaper plunk_refresh_segment_count.",
      returns:
        "The recomputed segment state.",
      useWhen:
        "Contacts or events changed and the segment must be current before you send to it.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/segments/${enc(id)}/compute`),
  },
  {
    name: "plunk_refresh_segment_count",
    title: "Refresh segment count",
    description: describe({
      purpose:
        "Recalculate a segment's cached member count.",
      notFor:
        "Re-evaluating membership itself, which is plunk_compute_segment. This updates the number, not who is in it.",
      returns:
        "The refreshed count.",
      useWhen:
        "A displayed size looks stale and you only need the figure corrected.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/segments/${enc(id)}/refresh`),
  },
];
