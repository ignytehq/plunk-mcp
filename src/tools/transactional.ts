import { z } from "zod";
import type { ToolDef } from "../types.js";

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
    description: "Send a transactional email. Provide subject+body OR a template UUID.",
    schema: SendSchema,
    handler: (args, plunk) => plunk.post("/v1/send", args),
  },
  {
    name: "plunk_track_event",
    description: "Track an event for a contact (creates the contact if missing). Used to drive workflows and segment filters. Requires PLUNK_PUBLIC_KEY (pk_*) to be set — /v1/track is gated by the public key, not the secret key.",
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
    description: "Validate that an email address is deliverable.",
    schema: VerifySchema,
    handler: (args, plunk) => plunk.post("/v1/verify", args),
    capability: "verify",
  },
];
