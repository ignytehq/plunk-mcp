import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

const Id = z.object({ id: z.string().describe("Contact UUID") });
const PublicId = z.object({
  id: z.string().describe(
    "Contact's PUBLIC id — the id embedded in unsubscribe links, distinct from the regular UUID. Get it from plunk_get_contact (returns it alongside the regular id).",
  ),
});

const Pagination = z.object({
  page: z.number().int().optional().describe("Legacy page-based pagination. Prefer `cursor`."),
  cursor: z.string().optional().describe("Cursor-based pagination token from a previous response."),
  limit: z.number().int().optional(),
  search: z.string().optional().describe("Case-insensitive substring match on email."),
  subscribed: z.boolean().optional().describe("Filter by subscription state. Omit for both."),
  sort: z.enum(["email", "createdAt", "alphabetical", "latest"]).optional().describe("Column to sort by. `email` and `createdAt` are v0.12+; `alphabetical` and `latest` are legacy aliases."),
  dir: z.enum(["asc", "desc"]).optional().describe("Sort direction (used with `sort=email|createdAt`)."),
});

const Create = z.object({
  email: z.string(),
  subscribed: z.boolean().optional(),
  data: z.record(z.string(), z.any()).optional().describe("Custom contact fields, e.g. {plan: 'pro'}"),
});

const Update = z.object({
  id: z.string(),
  email: z.string().optional(),
  subscribed: z.boolean().optional(),
  data: z.record(z.string(), z.any()).optional(),
}).describe("Patch an existing contact. Only fields provided are updated.");

const BulkIds = z.object({
  contactIds: z.array(z.guid()).min(1).max(1000),
});

const Lookup = z.object({
  emails: z.array(z.string()).min(1).max(500).describe("Up to 500 emails to look up at once"),
});

const FieldRef = z.object({ field: z.string().describe("Custom field name") });

const Import = z.object({
  contacts: z.array(z.object({
    email: z.string(),
    subscribed: z.boolean().optional(),
    data: z.record(z.string(), z.any()).optional(),
  })).describe("Inline contact list (alternative to CSV)"),
}).passthrough().describe("Import contacts. Plunk also accepts CSV upload variants — pass extra fields as needed.");

const JobId = z.object({ jobId: z.string() });

export const contactTools: ToolDef[] = [
  {
    name: "plunk_list_contacts",
    description: "List contacts. Supports cursor pagination, search (case-insensitive email substring), subscription-state filter, and column sort. `subscribed`, `sort=email|createdAt`, and `dir` require Plunk v0.12+.",
    schema: Pagination,
    handler: (args, plunk) => {
      const qs = new URLSearchParams();
      if (args.page) qs.set("page", String(args.page));
      if (args.cursor) qs.set("cursor", args.cursor);
      if (args.limit) qs.set("limit", String(args.limit));
      if (args.search) qs.set("search", args.search);
      if (args.subscribed !== undefined) qs.set("subscribed", String(args.subscribed));
      if (args.sort) qs.set("sort", args.sort);
      if (args.dir) qs.set("dir", args.dir);
      const q = qs.toString();
      return plunk.get(`/contacts${q ? `?${q}` : ""}`);
    },
  },
  {
    name: "plunk_get_contact",
    description: "Get a single contact by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/contacts/${enc(id)}`),
  },
  {
    name: "plunk_create_contact",
    description: "Create or upsert a contact by email. Emails are normalized server-side (case + whitespace) on v0.12+, so you don't need to lowercase or trim client-side.",
    schema: Create,
    handler: (args, plunk) => plunk.post("/contacts", args),
  },
  {
    name: "plunk_update_contact",
    description: "Update fields on an existing contact (PATCH). Pass `email` to change the address — returns 409 if another contact already uses it. In `data`, null deletes a key, empty strings are ignored, reserved keys are filtered out.",
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/contacts/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_contact",
    description: "Delete a contact by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/contacts/${enc(id)}`),
  },
  {
    name: "plunk_subscribe_contact",
    description:
      "Subscribe a contact via their public id (the id embedded in unsubscribe links, NOT the regular UUID). For batch subscribes by regular id, use plunk_bulk_subscribe_contacts.",
    schema: PublicId,
    handler: ({ id }, plunk) => plunk.post(`/contacts/public/${enc(id)}/subscribe`),
  },
  {
    name: "plunk_unsubscribe_contact",
    description:
      "Unsubscribe a contact via their public id. For batch unsubscribes by regular id, use plunk_bulk_unsubscribe_contacts.",
    schema: PublicId,
    handler: ({ id }, plunk) => plunk.post(`/contacts/public/${enc(id)}/unsubscribe`),
  },
  {
    name: "plunk_lookup_contacts",
    description: "Bulk-lookup contacts by email (returns existence/subscription status). Up to 500 at a time.",
    schema: Lookup,
    handler: (args, plunk) => plunk.post("/contacts/lookup", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_import_contacts",
    description: "Start a bulk contact import job. Returns a jobId — poll plunk_get_import_status to track.",
    schema: Import,
    handler: (args, plunk) => plunk.post("/contacts/import", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_get_import_status",
    description: "Get the status of a contact import job.",
    schema: JobId,
    handler: ({ jobId }, plunk) => plunk.get(`/contacts/import/${enc(jobId)}`),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_subscribe_contacts",
    description: "Mark up to 1000 contacts as subscribed in one call.",
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-subscribe", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_unsubscribe_contacts",
    description: "Mark up to 1000 contacts as unsubscribed in one call.",
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-unsubscribe", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_delete_contacts",
    description: "Delete up to 1000 contacts in one call.",
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-delete", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_get_bulk_job_status",
    description: "Get the status of a bulk subscribe/unsubscribe/delete job.",
    schema: JobId,
    handler: ({ jobId }, plunk) => plunk.get(`/contacts/bulk/${enc(jobId)}`),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_list_contact_fields",
    description: "List all custom contact fields known to the project.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/contacts/fields"),
    capability: "contacts_fields",
  },
  {
    name: "plunk_get_field_values",
    description: "List all distinct values currently stored for a custom field.",
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.get(`/contacts/fields/${enc(field)}/values`),
    capability: "contacts_fields",
  },
  {
    name: "plunk_get_field_usage",
    description: "Show where (campaigns, segments, workflows) a custom field is referenced.",
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.get(`/contacts/fields/${enc(field)}/usage`),
    capability: "contacts_fields",
  },
  {
    name: "plunk_delete_contact_field",
    description: "Delete a custom contact field across all contacts.",
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.delete(`/contacts/fields/${enc(field)}`),
    capability: "contacts_fields",
  },
];
