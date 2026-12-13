import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";
import { withoutBodies } from "../lists.js";

const ListQuery = z.object({
  search: z.string().optional().describe("Filter by name or subject."),
  type: z.enum(["TRANSACTIONAL", "MARKETING", "HEADLESS"]).optional(),
  page: z.number().int().min(1).optional().describe("Default 1."),
  pageSize: z.number().int().min(1).max(100).optional().describe("Default 20."),
  sort: z.enum(["name", "createdAt", "updatedAt"]).optional().describe("Default: newest first."),
  dir: z.enum(["asc", "desc"]).optional(),
});

const Id = z.object({ id: z.string().describe("Template UUID") });

const Create = z.object({
  name: z.string(),
  description: z.string().optional(),
  subject: z.string(),
  body: z.string().describe("HTML body"),
  from: z.string().describe("Sender email — must be on a verified domain."),
  fromName: z.string().nullish(),
  replyTo: z.string().nullish(),
  type: z.enum(["TRANSACTIONAL", "MARKETING", "HEADLESS"]).optional(),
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
});

const BulkDelete = z.object({
  ids: z.array(z.guid()).min(1).max(1000).describe("Template UUIDs to delete (up to 1000). Fails if any template is still referenced by a campaign or workflow."),
});

export const templateTools: ToolDef[] = [
  {
    name: "plunk_list_templates",
    title: "List templates",
    description: describe({
      purpose:
        "List the project's reusable email templates, with their ids, names, subjects and types.",
      notFor:
        "A template's HTML (plunk_get_template) or where it is used (plunk_get_template_usage).",
      returns:
        "A page of templates without their bodies, and the total, so further pages can be asked for.",
      useWhen:
        "You need a template id to reference from a send, campaign or workflow step, or the user asks what templates exist.",
    }),
    schema: ListQuery,
    handler: async (args, plunk) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(args)) if (v !== undefined) qs.set(k, String(v));
      const q = qs.toString();
      return withoutBodies(await plunk.get(`/templates${q ? `?${q}` : ""}`), "plunk_get_template");
    },
  },
  {
    name: "plunk_get_template",
    title: "Get template",
    description: describe({
      purpose:
        "Fetch one template in full, including its HTML body and subject.",
      notFor:
        "Browsing what exists — use plunk_list_templates, which is far cheaper than fetching bodies one by one.",
      returns:
        "The complete template record.",
      useWhen:
        "You are about to edit a template and need its current body, or the user asks what a specific template says.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/templates/${enc(id)}`),
  },
  {
    name: "plunk_create_template",
    title: "Create template",
    description: describe({
      purpose:
        "Create a reusable email template that sends, campaigns and workflow steps can reference by id.",
      notFor:
        "A one-off email. plunk_send_transactional takes an inline subject and body directly, with no template needed.",
      returns:
        "The created template including its id.",
      useWhen:
        "The same email will be sent more than once, or a workflow step needs something to point at.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/templates", args),
  },
  {
    name: "plunk_update_template",
    title: "Update template",
    description: describe({
      purpose:
        "Change fields on an existing template. Only the fields supplied are modified.",
      notFor:
        "Creating a variant while keeping the original — duplicate it first with plunk_duplicate_template, then edit the copy.",
      returns:
        "The updated template.",
      useWhen:
        "Editing copy in place, where every campaign and workflow referencing this template should pick up the change.",
      note:
        "Live campaigns and workflows referencing this template will use the new content on their next send.",
    }),
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/templates/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_template",
    title: "Delete template",
    description: describe({
      purpose:
        "Permanently delete one template.",
      notFor:
        "Clearing out many at once — plunk_bulk_delete_templates handles up to 1000 in a single atomic call.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "A template is genuinely unwanted. Check plunk_get_template_usage first; the call fails if a campaign or workflow still references it.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/templates/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_template",
    title: "Duplicate template",
    description: describe({
      purpose:
        "Copy a template, body and all, into a new independent template.",
      notFor:
        "Editing the original, which is plunk_update_template.",
      returns:
        "The new copy including its own id.",
      useWhen:
        "Building a variant of something that works, without risking the version already in use.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/templates/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_templates",
    title: "Bulk delete templates",
    description: describe({
      purpose:
        "Permanently delete up to 1000 templates in one atomic call.",
      notFor:
        "A single template — plunk_delete_template is clearer and its failure message is more specific.",
      returns:
        "The outcome of the batch.",
      useWhen:
        "Clearing out many templates at once, typically after an audit.",
      note:
        "Atomic: if any template in the batch is still referenced by a campaign or workflow, none are deleted. Asks for confirmation before running.",
    }),
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/templates/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_get_template_usage",
    title: "Template usage",
    description: describe({
      purpose:
        "List the campaigns and workflows that reference a template.",
      notFor:
        "Delivery numbers. This reports references, not opens or clicks — those are plunk_get_campaign_stats.",
      returns:
        "The campaigns and workflows pointing at this template.",
      useWhen:
        "Before deleting or editing a template, to see what a change would affect.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/templates/${enc(id)}/usage`),
  },
];
