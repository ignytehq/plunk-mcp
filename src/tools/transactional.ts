import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

const recipient = z.union([
  z.string().describe("Email address"),
  z.object({ name: z.string().optional(), email: z.string() }),
]);

const SendSchema = z.object({
  to: z.union([recipient, z.array(recipient)]).describe("Recipient email, object, or array"),
  subject: z.string().optional().describe("Subject line. Required unless template is provided."),
  body: z.string().optional().describe("HTML or text body. Required unless template is provided."),
  template: z.guid().optional().describe("Template UUID to use instead of subject/body."),
  subscribed: z.boolean().optional(),
  name: z.string().optional().describe("Sender display name (legacy field)."),
  from: z.union([
    z.string(),
    z.object({ name: z.string().optional(), email: z.string() }),
  ]).optional().describe("Sender. Optional — falls back to the project's default sender when omitted."),
  reply: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  data: z.record(z.string(), z.any()).optional().describe("Variables for template/body interpolation."),
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string().describe("Base64-encoded file content."),
    contentType: z.string(),
    contentId: z.string().optional(),
    disposition: z.enum(["attachment", "inline"]).optional(),
  })).optional(),
});

const TrackSchema = z.object({
  event: z.string().describe("Event name, e.g. 'user-signup'"),
  email: z.string().describe("Contact email. Contact is auto-created if missing."),
  subscribed: z.boolean().optional().describe(
    "Subscription state to apply. Omit to preserve the contact's current state (new contacts default to subscribed). Pass false to track an event without resubscribing an unsubscribed contact."
  ),
  data: z.record(z.string(), z.any()).optional().describe(
    "Event/contact data. Use {value, persistent: false} to scope to workflows only."
  ),
});

const VerifySchema = z.object({
  email: z.string().describe("Email address to validate."),
});

export const transactionalTools: ToolDef[] = [
  {
    name: "plunk_send_transactional",
    title: "Send email",
    description: describe({
      purpose:
        "Send a one-off email to specific recipients, with an inline subject and body or a template id.",
      notFor:
        "Mail to a list or segment — that is a campaign (plunk_create_campaign then plunk_send_campaign), which respects unsubscribes properly.",
      returns:
        "Confirmation of the send.",
      useWhen:
        "Messaging a named person or small set of people: a receipt, a reply, a notification.",
      note:
        "Supply subject and body, or template. from is optional and falls back to the project's default sender. Sending to more than one recipient asks for confirmation first.",
    }),
    schema: SendSchema,
    handler: (args, plunk) => plunk.post("/v1/send", args),
  },
  {
    name: "plunk_track_event",
    title: "Track event",
    description: describe({
      purpose:
        "Record that a contact did something. Events drive workflow triggers and segment filters, and the contact is created if it does not exist.",
      notFor:
        "Reading events back — that is plunk_list_events or plunk_get_contact_events. This writes one.",
      returns:
        "Confirmation that the event was recorded.",
      useWhen:
        "Something happened that automation should react to, or that you want to segment on later.",
      note:
        "Omitting subscribed preserves the contact's current subscription state; passing true would resubscribe someone who opted out. Uses PLUNK_PUBLIC_KEY when set, otherwise upserts the contact first.",
    }),
    schema: TrackSchema,
    handler: (args, plunk) => {
      if (!plunk.hasPublicKey()) {
        throw new Error(
          "PLUNK_PUBLIC_KEY env var is required for plunk_track_event. Plunk's /v1/track endpoint is gated by the public API key (pk_*), not the secret key.",
        );
      }
      return plunk.publicPost("/v1/track", args);
    },
  },
  {
    name: "plunk_verify_email",
    title: "Verify email address",
    description: describe({
      purpose:
        "Check whether an address is plausibly deliverable: syntax, disposable-domain lists, plus-addressing and MX records.",
      notFor:
        "Checking whether someone is already a contact — use plunk_get_contact or plunk_lookup_contacts. This validates an address, not your database.",
      returns:
        "A verdict on the address with the reasons behind it.",
      useWhen:
        "Before adding an address a user typed, or when investigating bounces.",
    }),
    schema: VerifySchema,
    handler: (args, plunk) => plunk.post("/v1/verify", args),
    capability: "verify",
  },
];
