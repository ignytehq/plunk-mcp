import type { PlunkClient } from "./plunk.js";

/**
 * Which tools require a human to confirm, and what the human is asked.
 *
 * A builder returns the prompt text, or `null` when this particular call does
 * not need confirming (a one-recipient send, say). Building is async so the
 * prompt can be grounded in what the API actually reports — the model supplies
 * the campaign ID, the server supplies the recipient count, so the model cannot
 * understate the blast radius of what it is asking for.
 *
 * Deliberately narrower than `destructiveHint`. Annotations describe every
 * mutating tool; this gate covers only what is irreversible AND wide: mail to
 * more than one person, and bulk operations over up to 1000 objects. Gating
 * single deletes as well would train people to set
 * PLUNK_ALLOW_UNCONFIRMED_SENDS and lose the gate entirely.
 */
export type ConfirmationBuilder = (
  args: any,
  plunk: PlunkClient,
) => Promise<string | null>;

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Flattens the `to` union — string | {email} | array of either — to addresses. */
function recipientsOf(to: unknown): string[] {
  const list = Array.isArray(to) ? to : [to];
  return list
    .map((r) => (typeof r === "string" ? r : (r as { email?: string })?.email))
    .filter((e): e is string => typeof e === "string" && e.length > 0);
}

function preview(addresses: string[], cap = 10): string {
  const shown = addresses.slice(0, cap).join(", ");
  return addresses.length > cap ? `${shown}, …` : shown;
}

/** Best-effort lookup — a confirmation prompt must never fail the call. */
async function describeCampaign(
  id: string,
  plunk: PlunkClient,
): Promise<{ name: string; subject: string; audience: string }> {
  try {
    const c = (await plunk.get(`/campaigns/${encodeURIComponent(id)}`)) as any;
    const count =
      typeof c?.recipients === "number"
        ? plural(c.recipients, "recipient")
        : typeof c?.audienceCount === "number"
          ? plural(c.audienceCount, "recipient")
          : `its ${c?.audienceType ?? "configured"} audience`;
    return {
      name: c?.name ?? id,
      subject: c?.subject ?? "—",
      audience: count,
    };
  } catch {
    return { name: id, subject: "—", audience: "its configured audience" };
  }
}

export const CONFIRMATIONS: Record<string, ConfirmationBuilder> = {
  // ── sends ───────────────────────────────────────────────────────────────
  plunk_send_campaign: async (args, plunk) => {
    const { name, subject, audience } = await describeCampaign(args.id, plunk);
    const when = args.scheduledFor ? `scheduled for ${args.scheduledFor}` : "sent immediately";
    return (
      `Send campaign "${name}" (subject: "${subject}") to ${audience}? ` +
      `It will be ${when}. This cannot be undone.`
    );
  },

  // One-off mail to one person is the everyday case; gating it would make the
  // server unusable for its main job. More than one is a blast.
  plunk_send_transactional: async (args) => {
    const addresses = recipientsOf(args.to);
    if (addresses.length <= 1) {
      return null;
    }
    const at = args.delivery?.at;
    return at
      ? `Schedule this email to ${plural(addresses.length, "recipient")} (${preview(addresses)}) ` +
          `for ${at}? It can be cancelled until it goes out.`
      : `Send this email to ${plural(addresses.length, "recipient")} ` +
          `(${preview(addresses)})? This cannot be undone.`;
  },

  // ── bulk operations ─────────────────────────────────────────────────────
  plunk_bulk_delete_campaigns: async (args) =>
    `Permanently delete ${plural(args.ids?.length ?? 0, "campaign")}? This cannot be undone.`,

  plunk_bulk_delete_workflows: async (args) =>
    `Permanently delete ${plural(args.ids?.length ?? 0, "workflow")}, including their execution ` +
    `history? This cannot be undone.`,

  plunk_bulk_delete_templates: async (args) =>
    `Permanently delete ${plural(args.ids?.length ?? 0, "template")}? This cannot be undone.`,

  plunk_bulk_delete_contacts: async (args) =>
    `Permanently delete ${plural(args.contactIds?.length ?? 0, "contact")}, including their event ` +
    `history? This cannot be undone.`,

  plunk_bulk_unsubscribe_contacts: async (args) =>
    `Unsubscribe ${plural(args.contactIds?.length ?? 0, "contact")} from marketing email? ` +
    `Re-subscribing them without their consent is not something you should do.`,

  // Kept rather than withheld (see README), but removing a sender domain stops
  // every campaign and transactional send from that domain, and re-adding it
  // means re-verifying DNS.
  plunk_delete_domain: async (args) =>
    `Remove sending domain ${args.id}? Mail can no longer be sent from it until the domain is ` +
    `added again and its DNS re-verified.`,

  plunk_cancel_all_workflow_executions: async (args) =>
    `Cancel every in-flight execution of workflow ${args.id}? Contacts partway through it stop ` +
    `where they are, and scheduled steps will not run. This cannot be undone.`,
};

export function confirmationFor(name: string): ConfirmationBuilder | undefined {
  return CONFIRMATIONS[name];
}
