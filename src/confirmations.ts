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
 * mutating tool; this gate covers what is irreversible AND wide (mail to more
 * than one person, bulk operations over up to 1000 objects) and the moments an
 * automation that sends email goes live, widens or is started. Gating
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

/**
 * Single-campaign routes answer `{success, data}`; most others answer the
 * record itself. `success` is what tells them apart: a contact has a `data`
 * field of its own.
 */
const record = (response: any): any => (response?.success !== undefined ? response.data : response);

/** Best-effort lookup — a confirmation prompt must never fail the call. */
async function describeCampaign(
  id: string,
  plunk: PlunkClient,
): Promise<{ name: string; subject: string; audience: string }> {
  try {
    const c = record(await plunk.get(`/campaigns/${encodeURIComponent(id)}`));
    const count =
      typeof c?.totalRecipients === "number"
        ? plural(c.totalRecipients, "recipient")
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

type WorkflowFacts = {
  name: string;
  /** Undefined when the workflow could not be read. */
  enabled?: boolean;
  emailSteps?: number;
  allowReentry?: boolean;
  throttled?: boolean;
};

/** Unlike a campaign's, a failed lookup here must not read as "sends no email": callers ask when unsure. */
async function describeWorkflow(id: string, plunk: PlunkClient): Promise<WorkflowFacts> {
  try {
    const w = record(await plunk.get(`/workflows/${encodeURIComponent(id)}`));
    return {
      name: w?.name ?? id,
      enabled: typeof w?.enabled === "boolean" ? w.enabled : undefined,
      emailSteps: Array.isArray(w?.steps)
        ? w.steps.filter((s: any) => s?.type === "SEND_EMAIL").length
        : undefined,
      allowReentry: w?.allowReentry,
      throttled: w?.throttle === undefined ? undefined : w.throttle !== null,
    };
  } catch {
    return { name: id };
  }
}

const emailsPerContact = (w: WorkflowFacts) =>
  w.emailSteps === undefined
    ? "It may send email (its steps could not be read)."
    : `It can send each contact up to ${plural(w.emailSteps, "email")}.`;

/**
 * Adding an email step to a live workflow is a send in waiting. Together with
 * the prompt on enabling, it means every email step in a live workflow has been
 * approved by a person, including one built after creating it already enabled.
 */
const addingStep: ConfirmationBuilder = async (args, plunk) => {
  if (args.type !== "SEND_EMAIL") {
    return null;
  }
  const w = await describeWorkflow(args.id, plunk);
  if (w.enabled === false) {
    return null;
  }
  return (
    `Add the email step "${args.name}" to workflow "${w.name}"` +
    `${w.enabled ? ", which is live" : ""}? Contacts who reach it will be emailed. ` +
    `Sent email cannot be recalled.`
  );
};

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

  // ── workflows that send email ───────────────────────────────────────────
  plunk_update_workflow: async (args, plunk) => {
    const touchesEntry =
      args.triggerType !== undefined ||
      args.triggerConfig !== undefined ||
      args.allowReentry === true ||
      args.throttle !== undefined;
    // Switching off is never held up, and enabling later asks anyway.
    if (args.enabled === false || (args.enabled !== true && !touchesEntry)) {
      return null;
    }

    const w = await describeWorkflow(args.id, plunk);
    if (w.emailSteps === 0) {
      return null;
    }

    const changes: string[] = [];
    if (args.triggerType !== undefined || args.triggerConfig !== undefined) {
      const event = args.triggerConfig?.eventName;
      changes.push(event ? `start on "${event}"` : "change what starts it");
    }
    if (args.allowReentry === true && w.allowReentry !== true) {
      changes.push("let contacts enter more than once");
    }
    // Adding a limit where there was none only narrows who gets email.
    if (args.throttle !== undefined && w.throttled !== false) {
      changes.push("change how often a contact can enter");
    }

    const enabling = args.enabled === true && w.enabled !== true;
    if (enabling) {
      const also = changes.length ? ` It will also ${changes.join(" and ")}.` : "";
      return (
        `Turn on workflow "${w.name}"? Contacts who trigger it from now on will enter it. ` +
        `${emailsPerContact(w)}${also} Sent email cannot be recalled.`
      );
    }
    if (w.enabled === false || changes.length === 0) {
      return null;
    }
    return (
      `Change workflow "${w.name}"${w.enabled ? ", which is live" : ""}: ${changes.join(" and ")}? ` +
      `${emailsPerContact(w)} Sent email cannot be recalled.`
    );
  },

  plunk_add_workflow_step: addingStep,
  plunk_insert_workflow_step: addingStep,

  plunk_start_workflow_execution: async (args, plunk) => {
    const w = await describeWorkflow(args.id, plunk);
    if (w.emailSteps === 0) {
      return null;
    }
    let contact = `contact ${args.contactId}`;
    try {
      contact = record(await plunk.get(`/contacts/${encodeURIComponent(args.contactId)}`))?.email ?? contact;
    } catch {
      // A key that cannot read contacts: the id will have to do.
    }
    return (
      `Start workflow "${w.name}" for ${contact} now? ${emailsPerContact(w)} ` +
      `Sent email cannot be recalled.`
    );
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
