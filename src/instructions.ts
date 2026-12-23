import type { ProjectRegistry } from "./projects.js";

/**
 * Guidance the client gives the model once, up front. Only what no single
 * tool description can say: how tools fit together, and what to expect from
 * confirmations. Anything about one tool belongs in that tool's description.
 */
export function instructionsFor(registry: ProjectRegistry, readOnly: boolean): string {
  const parts = [
    "Plunk is an email platform. These tools cover its transactional email, contacts, segments, templates, " +
      "campaigns, workflows, events and analytics.",
  ];

  if (registry.multi) {
    parts.push(
      `Several Plunk projects are connected: ${registry.choices()}. Every call names one with \`project\`. ` +
        "Ids from one project mean nothing in another. If it is unclear which project the user means, ask.",
    );
  }

  if (readOnly) {
    parts.push("This server is read-only: nothing can be created, changed, sent or deleted through it.");
    return parts.join("\n\n");
  }

  parts.push(
    "Email to an audience is a campaign: plunk_create_campaign, then plunk_test_campaign so the user can see it, " +
      "then plunk_send_campaign. plunk_send_transactional is for individual messages; never loop it over a list, " +
      "which bypasses campaign reporting and unsubscribe handling.",
    "Build a workflow while it is disabled: plunk_create_workflow, add and connect its steps, read it back with " +
      "plunk_get_workflow, and only then enable it with plunk_update_workflow.",
    "Sender addresses must be on a verified domain (plunk_list_domains).",
    "Sends to several people, bulk deletes and putting an emailing workflow live ask the user to approve first. " +
      "If they decline, stop: do not retry, split the action into smaller calls, or reach the same result another way.",
  );
  return parts.join("\n\n");
}
