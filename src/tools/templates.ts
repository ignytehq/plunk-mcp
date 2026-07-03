import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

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
  ids: z.array(z.string().uuid()).min(1).max(1000).describe("Template UUIDs to delete (up to 1000). Fails if any template is still referenced by a campaign or workflow."),
});

export const templateTools: ToolDef[] = [
  {
    name: "plunk_list_templates",
    description: "List all email templates.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/templates"),
  },
  {
    name: "plunk_get_template",
    description: "Get a template by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/templates/${enc(id)}`),
  },
  {
    name: "plunk_create_template",
    description: "Create a reusable email template. Reference its UUID from send/campaign/workflow tools.",
    schema: Create,
    handler: (args, plunk) => plunk.post("/templates", args),
  },
  {
    name: "plunk_update_template",
    description: "Update fields on a template.",
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/templates/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_template",
    description: "Delete a template. Fails if referenced by a campaign or workflow.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/templates/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_template",
    description: "Duplicate a template.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/templates/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_templates",
    description: "Delete up to 1000 templates in a single atomic call (Plunk v0.12+). Fails atomically if any template is still referenced.",
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/templates/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_get_template_usage",
    description: "Show where a template is used (campaigns, workflows).",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/templates/${enc(id)}/usage`),
  },
];
