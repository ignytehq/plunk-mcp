import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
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

const Snooze = z.object({
  id: z.string().describe("Contact UUID."),
  duration: z.enum(["2_weeks", "1_month", "6_months", "1_year"]).describe(
    "How long to pause email for. The contact resubscribes automatically when it expires.",
  ),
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
    title: "List contacts",
    description: describe({
      purpose:
        "Browse or search contacts, with cursor pagination, email search, subscription filter and sorting.",
      notFor:
        "Resolving a batch of known addresses to contacts — plunk_lookup_contacts does that in one call instead of searching repeatedly.",
      returns:
        "A page of contacts with a cursor for the next page.",
      useWhen:
        "Exploring who is in the project, or finding a contact whose exact address you do not have.",
      note:
        "Prefer narrowing with search or subscribed over paging through everything. The subscribed filter and sorting require Plunk v0.12+.",
    }),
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
    title: "Get contact",
    description: describe({
      purpose:
        "Fetch one contact by id, including custom data and subscription state.",
      notFor:
        "Looking someone up by email address — use plunk_lookup_contacts, which takes addresses directly.",
      returns:
        "The complete contact record.",
      useWhen:
        "You already have a contact id and need the full picture.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/contacts/${enc(id)}`),
  },
  {
    name: "plunk_create_contact",
    title: "Create contact",
    description: describe({
      purpose:
        "Create a contact, or update it if the email already exists. Safe to call twice.",
      notFor:
        "Adding many at once, which is plunk_import_contacts.",
      returns:
        "The created or updated contact.",
      useWhen:
        "Adding a single person, or ensuring one exists before acting on them.",
      note:
        "Emails are normalised server-side for case and whitespace on Plunk v0.12+.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/contacts", args),
  },
  {
    name: "plunk_update_contact",
    title: "Update contact",
    description: describe({
      purpose:
        "Change a contact's email address or custom data. Only the fields supplied are modified.",
      notFor:
        "Changing subscription state, which has its own tools: plunk_subscribe_contact and plunk_unsubscribe_contact.",
      returns:
        "The updated contact.",
      useWhen:
        "Correcting an address or setting custom fields.",
      note:
        "In the data object, null deletes a key, empty strings are ignored, and reserved keys are filtered. Changing an email to one already in use returns 409.",
    }),
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/contacts/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_contact",
    title: "Delete contact",
    description: describe({
      purpose:
        "Permanently delete one contact and their event history.",
      notFor:
        "Stopping mail to someone, which is plunk_unsubscribe_contact — deleting loses the record that they opted out, so they can be re-added by a later import.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "Genuine erasure is wanted, such as a data-deletion request.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/contacts/${enc(id)}`),
  },
  {
    name: "plunk_subscribe_contact",
    title: "Subscribe contact",
    description: describe({
      purpose:
        "Opt a contact back in to marketing email.",
      notFor:
        "Creating someone who does not exist yet, which is plunk_create_contact.",
      returns:
        "The updated subscription state.",
      useWhen:
        "Someone has asked to start receiving mail again. Do not use this to reverse an unsubscribe they chose.",
    }),
    schema: PublicId,
    handler: ({ id }, plunk) => plunk.post(`/contacts/public/${enc(id)}/subscribe`),
  },
  {
    name: "plunk_unsubscribe_contact",
    title: "Unsubscribe contact",
    description: describe({
      purpose:
        "Opt a contact out of marketing email. Transactional mail is unaffected.",
      notFor:
        "Erasing them, which is plunk_delete_contact. Unsubscribing keeps the record that they opted out, which is what prevents them being mailed again.",
      returns:
        "The updated subscription state.",
      useWhen:
        "Someone asks to stop receiving mail. This is almost always the right tool rather than deletion.",
      note:
        "If they only want a break rather than to leave, plunk_snooze_contact pauses email for a set period and resubscribes them afterwards.",
    }),
    schema: PublicId,
    handler: ({ id }, plunk) => plunk.post(`/contacts/public/${enc(id)}/unsubscribe`),
  },
  {
    name: "plunk_snooze_contact",
    title: "Snooze contact",
    description: describe({
      purpose:
        "Pause marketing email to a contact for a fixed period, after which they resubscribe automatically.",
      notFor:
        "A permanent opt-out, which is plunk_unsubscribe_contact. Snoozing is a break, not a goodbye.",
      returns:
        "The contact with its subscription state and the date the snooze expires.",
      useWhen:
        "Someone wants a rest from your email rather than to leave. Offering this instead of unsubscribing keeps the relationship and avoids a spam complaint.",
      note:
        "Requires Plunk v0.15+. While snoozed the contact counts as unsubscribed and is excluded from every send. Durations: 2_weeks, 1_month, 6_months, 1_year.",
    }),
    schema: Snooze,
    handler: ({ id, duration }, plunk) =>
      plunk.post(`/contacts/public/${enc(id)}/snooze`, { duration }),
  },
  {
    name: "plunk_lookup_contacts",
    title: "Look up contacts by email",
    description: describe({
      purpose:
        "Resolve up to 500 email addresses to contacts in one call. Reads only; nothing is created.",
      notFor:
        "Browsing or searching by partial address, which is plunk_list_contacts.",
      returns:
        "The matching contacts, and which addresses had no match.",
      useWhen:
        "You hold a list of addresses and need their ids or subscription states — far better than one lookup per address.",
    }),
    schema: Lookup,
    handler: (args, plunk) => plunk.post("/contacts/lookup", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_import_contacts",
    title: "Import contacts",
    description: describe({
      purpose:
        "Import many contacts at once. Runs as a background job.",
      notFor:
        "One person, which is plunk_create_contact.",
      returns:
        "A job id to poll with plunk_get_import_status.",
      useWhen:
        "Loading a list from elsewhere.",
      note:
        "Only import addresses that consented to hear from you. Importing an unconsented list is how a sending domain gets burned.",
    }),
    schema: Import,
    handler: (args, plunk) => plunk.post("/contacts/import", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_get_import_status",
    title: "Import status",
    description: describe({
      purpose:
        "Check how an import job started by plunk_import_contacts is progressing.",
      notFor:
        "Bulk subscribe, unsubscribe or delete jobs — those are polled with plunk_get_bulk_job_status.",
      returns:
        "The job's state, progress and any errors.",
      useWhen:
        "After starting an import, to confirm it finished and see what failed.",
    }),
    schema: JobId,
    handler: ({ jobId }, plunk) => plunk.get(`/contacts/import/${enc(jobId)}`),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_subscribe_contacts",
    title: "Bulk subscribe",
    description: describe({
      purpose:
        "Opt up to 1000 existing contacts back in to marketing email.",
      notFor:
        "Reversing unsubscribes people chose for themselves. Only use this where consent genuinely exists.",
      returns:
        "A job id to poll with plunk_get_bulk_job_status.",
      useWhen:
        "Correcting a mistaken mass unsubscribe, or migrating consent recorded elsewhere.",
    }),
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-subscribe", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_unsubscribe_contacts",
    title: "Bulk unsubscribe",
    description: describe({
      purpose:
        "Opt up to 1000 contacts out of marketing email.",
      notFor:
        "Deleting them, which is plunk_bulk_delete_contacts.",
      returns:
        "A job id to poll with plunk_get_bulk_job_status.",
      useWhen:
        "Honouring a batch of opt-out requests, or suppressing a cohort that should not be mailed.",
      note:
        "Asks for confirmation before running.",
    }),
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-unsubscribe", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_bulk_delete_contacts",
    title: "Bulk delete contacts",
    description: describe({
      purpose:
        "Permanently delete up to 1000 contacts and their event histories.",
      notFor:
        "Stopping mail to them, which is plunk_bulk_unsubscribe_contacts — deletion loses the opt-out record, so a later import can re-add them.",
      returns:
        "A job id to poll with plunk_get_bulk_job_status.",
      useWhen:
        "Genuine erasure of a cohort is required.",
      note:
        "Asks for confirmation before running.",
    }),
    schema: BulkIds,
    handler: (args, plunk) => plunk.post("/contacts/bulk-delete", args),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_get_bulk_job_status",
    title: "Bulk job status",
    description: describe({
      purpose:
        "Check how a bulk subscribe, unsubscribe or delete job is progressing.",
      notFor:
        "Import jobs, which are polled with plunk_get_import_status.",
      returns:
        "The job's state, progress and any errors.",
      useWhen:
        "After starting a bulk operation, to confirm it completed.",
    }),
    schema: JobId,
    handler: ({ jobId }, plunk) => plunk.get(`/contacts/bulk/${enc(jobId)}`),
    capability: "contacts_bulk",
  },
  {
    name: "plunk_list_contact_fields",
    title: "List custom fields",
    description: describe({
      purpose:
        "List the custom data fields in use across contacts.",
      notFor:
        "The values stored in a field, which is plunk_get_field_values.",
      returns:
        "The field names in use.",
      useWhen:
        "Before writing a segment filter, so the field named is one that exists.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/contacts/fields"),
    capability: "contacts_fields",
  },
  {
    name: "plunk_get_field_values",
    title: "Field values",
    description: describe({
      purpose:
        "List the distinct values stored in one custom field.",
      notFor:
        "How many contacts have the field set at all, which is plunk_get_field_usage.",
      returns:
        "The distinct values for this field.",
      useWhen:
        "Building a segment filter and needing to know what to match against.",
    }),
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.get(`/contacts/fields/${enc(field)}/values`),
    capability: "contacts_fields",
  },
  {
    name: "plunk_get_field_usage",
    title: "Field usage",
    description: describe({
      purpose:
        "Report how widely a custom field is populated across contacts.",
      notFor:
        "The values themselves, which is plunk_get_field_values.",
      returns:
        "Usage figures for this field.",
      useWhen:
        "Deciding whether a field is worth segmenting on, or safe to delete.",
    }),
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.get(`/contacts/fields/${enc(field)}/usage`),
    capability: "contacts_fields",
  },
  {
    name: "plunk_delete_contact_field",
    title: "Delete custom field",
    description: describe({
      purpose:
        "Remove a custom field and its values from every contact.",
      notFor:
        "Clearing it on one contact — pass null for that key via plunk_update_contact instead.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "A field is genuinely obsolete. Check plunk_get_field_usage first; segments filtering on it will stop matching.",
    }),
    schema: FieldRef,
    handler: ({ field }, plunk) => plunk.delete(`/contacts/fields/${enc(field)}`),
    capability: "contacts_fields",
  },
];
