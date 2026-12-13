import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";

const Duration = z.string().describe("A duration such as '30m', '24h' or '7d', from 1 minute to 365 days.");

const Delivery = z
  .object({
    at: z
      .string()
      .optional()
      .describe(
        "Send later: an ISO 8601 date-time with a timezone, e.g. '2026-11-01T09:00:00-05:00', at most 30 days ahead. A time not in the future sends now.",
      ),
    throttle: z
      .union([
        Duration,
        z.object({
          window: Duration.optional(),
          key: z
            .string()
            .max(255)
            .optional()
            .describe("What counts as the same notification, e.g. 'order-shipped'. Required when sending without a template."),
          scope: z
            .enum(["recipient", "project"])
            .optional()
            .describe("recipient (default): once per recipient per window. project: once in the whole project per window."),
        }),
      ])
      .optional()
      .describe(
        "Send at most once per window. A recipient already sent this within the window is skipped (status `throttled`) and nothing is billed.",
      ),
  })
  .describe("When and how often the email may go out. Omit to send now.");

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
  idempotencyKey: z.string().max(255).optional().describe(
    "Optional. A unique string of your choosing that makes a retry safe: if this key was already used by the project, Plunk refuses the request with 409 instead of sending twice. Keys are remembered for 24 hours.",
  ),
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string().describe("Base64-encoded file content."),
    contentType: z.string(),
    contentId: z.string().optional(),
    disposition: z.enum(["attachment", "inline"]).optional(),
  })).optional(),
  delivery: Delivery.optional(),
});

const EmailId = z.object({ id: z.string().describe("Email id, from plunk_send_transactional's result or plunk_list_upcoming_sends (metadata.emailId).") });

const Reschedule = EmailId.extend({
  at: z
    .string()
    .describe("New send time: an ISO 8601 date-time with a timezone, at most 30 days ahead. A time not in the future sends it now."),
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
  idempotencyKey: z.string().max(255).optional().describe(
    "Optional. A unique string of your choosing that makes a retry safe: if this key was already used by the project, Plunk refuses the request with 409 instead of sending twice. Keys are remembered for 24 hours.",
  ),
});

const VerifySchema = z.object({
  email: z.string().describe("Email address to validate."),
});

export const transactionalTools: ToolDef[] = [
  {
    name: "plunk_get_email",
    title: "Get email",
    description: describe({
      purpose: "Look up one email the project sent or scheduled: its recipient, subject, status, and when it is scheduled for or was sent.",
      notFor: "Its HTML body (plunk_get_email_body) or every email to a contact (plunk_get_activity with contactId).",
      returns: "The email record with its status: scheduled, pending, sending, sent, delivered, failed or cancelled.",
      useWhen: "Checking whether a particular send went out, or before moving or cancelling a scheduled one.",
    }),
    schema: EmailId,
    handler: ({ id }, plunk) => plunk.get(`/emails/${enc(id)}`),
  },
  {
    name: "plunk_get_email_body",
    title: "Email body",
    description: describe({
      purpose: "Fetch the rendered subject and HTML body of one email as it was sent to its recipient.",
      notFor: "A template's source, which is plunk_get_template.",
      returns: "The email's subject and HTML body.",
      useWhen: "Checking exactly what a recipient received, with their variables filled in.",
    }),
    schema: EmailId,
    handler: ({ id }, plunk) => plunk.get(`/activity/emails/${enc(id)}`),
  },
  {
    name: "plunk_reschedule_email",
    title: "Reschedule email",
    description: describe({
      purpose: "Move a scheduled transactional email to another time, or send it now.",
      notFor: "Campaigns, which are rescheduled with plunk_update_campaign.",
      returns: "The email with its new time.",
      useWhen: "A scheduled email should go out earlier or later than planned.",
      note: "Refused with 409 once the email is sending, sent or cancelled.",
    }),
    schema: Reschedule,
    handler: ({ id, at }, plunk) => plunk.patch(`/emails/${enc(id)}`, { delivery: { at } }),
  },
  {
    name: "plunk_cancel_email",
    title: "Cancel scheduled email",
    description: describe({
      purpose: "Cancel a scheduled transactional email before it goes out. It is not sent and not billed.",
      notFor: "Campaigns (plunk_cancel_campaign) or workflow mail (plunk_cancel_workflow_execution). Mail already sent cannot be recalled.",
      returns: "The cancelled email.",
      useWhen: "A scheduled email is no longer wanted.",
      note: "Refused with 409 once the email is sending, sent or cancelled. If it was held by a throttle, the same notification may go out again straight away.",
    }),
    schema: EmailId,
    handler: ({ id }, plunk) => plunk.post(`/emails/${enc(id)}/cancel`, {}),
  },
  {
    name: "plunk_send_transactional",
    title: "Send email",
    description: describe({
      purpose:
        "Send a one-off email to specific recipients, with an inline subject and body or a template id.",
      notFor:
        "Mail to a list or segment — that is a campaign (plunk_create_campaign then plunk_send_campaign), which respects unsubscribes properly.",
      returns:
        "One result per recipient, with the email id and a status: queued, scheduled (with scheduledFor) or throttled.",
      useWhen:
        "Messaging a named person or small set of people: a receipt, a reply, a notification, now or at a set time.",
      note:
        "Supply subject and body, or template. from is optional and falls back to the project's default sender; a key limited to certain sending domains is refused for any other. delivery.at schedules it, and a scheduled email can be moved or cancelled until it goes out. Sending to more than one recipient asks for confirmation first. Pass idempotencyKey to make a retry safe after a timeout.",
    }),
    schema: SendSchema,
    handler: ({ idempotencyKey, ...body }, plunk) =>
      plunk.post("/v1/send", body, { idempotencyKey }),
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
        "Omitting subscribed preserves the contact's current subscription state; passing true would resubscribe someone who opted out. Works with or without PLUNK_PUBLIC_KEY: with it, one request; without it, the contact is upserted first and the event recorded against it. Pass idempotencyKey to make a retry safe after a timeout.",
    }),
    schema: TrackSchema,
    handler: async ({ idempotencyKey, ...args }, plunk) => {
      // /v1/track takes an email and upserts the contact, but it is the one
      // endpoint gated by the public key. With only a secret key, reproduce it
      // in two steps rather than failing: upsert the contact, then record the
      // event against its id.
      if (plunk.hasPublicKey()) {
        return plunk.publicPost("/v1/track", args, { idempotencyKey });
      }
      const { event, email, subscribed, data } = args;
      // `subscribed` is forwarded only when the caller set it. Defaulting it to
      // true here would resubscribe someone who had opted out, just because an
      // event was tracked for them.
      const contact = (await plunk.post("/contacts", {
        email,
        ...(subscribed === undefined ? {} : { subscribed }),
        ...(data === undefined ? {} : { data }),
      })) as { id?: string };
      if (!contact?.id) {
        throw new Error(
          `Could not resolve a contact for ${email} while tracking "${event}" without a public key.`,
        );
      }
      return plunk.post(
        "/events/track",
        { name: event, contactId: contact.id, data },
        { idempotencyKey },
      );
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
  },
];
