import { describe, expect, it } from "vitest";
import { allTools } from "../src/tools/index.js";
import { CONFIRMATIONS, confirmationFor } from "../src/confirmations.js";
import type { PlunkClient } from "../src/plunk.js";

/** A PlunkClient stand-in; the gate must never depend on a reachable API. */
const clientReturning = (body: unknown): PlunkClient =>
  ({ get: async () => body }) as unknown as PlunkClient;
const clientThatFails: PlunkClient =
  ({ get: async () => { throw new Error("ECONNREFUSED"); } }) as unknown as PlunkClient;

describe("confirmation table", () => {
  it("only gates tools that exist", () => {
    const names = new Set(allTools.map((t) => t.name));
    const orphans = Object.keys(CONFIRMATIONS).filter((n) => !names.has(n));
    expect(orphans).toEqual([]);
  });

  it("never gates a read-only tool", () => {
    for (const name of Object.keys(CONFIRMATIONS)) {
      const tool = allTools.find((t) => t.name === name)!;
      expect(tool.annotations?.readOnlyHint, `${name} is gated but read-only`).toBe(false);
    }
  });

  it("gates every tool that sends mail to an audience or deletes in bulk", () => {
    for (const name of [
      "plunk_send_campaign",
      "plunk_send_transactional",
      "plunk_bulk_delete_campaigns",
      "plunk_bulk_delete_workflows",
      "plunk_bulk_delete_templates",
      "plunk_bulk_delete_contacts",
      "plunk_bulk_unsubscribe_contacts",
      "plunk_cancel_all_workflow_executions",
      "plunk_delete_domain",
      "plunk_update_workflow",
      "plunk_add_workflow_step",
      "plunk_insert_workflow_step",
      "plunk_start_workflow_execution",
    ]) {
      expect(confirmationFor(name), `${name} is not gated`).toBeDefined();
    }
  });

  it("leaves everyday single-object tools ungated", () => {
    for (const name of [
      "plunk_create_contact",
      "plunk_update_campaign",
      "plunk_delete_contact",
      "plunk_track_event",
    ]) {
      expect(confirmationFor(name), `${name} should not prompt`).toBeUndefined();
    }
  });
});

describe("transactional send threshold", () => {
  const build = confirmationFor("plunk_send_transactional")!;

  it("does not prompt for one recipient", async () => {
    expect(await build({ to: "a@example.com" }, clientThatFails)).toBeNull();
    expect(await build({ to: { email: "a@example.com" } }, clientThatFails)).toBeNull();
    expect(await build({ to: ["a@example.com"] }, clientThatFails)).toBeNull();
  });

  it("prompts for more than one, counting accurately", async () => {
    const message = await build(
      { to: ["a@example.com", { email: "b@example.com" }, "c@example.com"] },
      clientThatFails,
    );
    expect(message).toContain("3 recipients");
    expect(message).toContain("a@example.com");
    expect(message).toContain("c@example.com");
  });

  it("caps the address preview rather than pasting hundreds in", async () => {
    const to = Array.from({ length: 40 }, (_, i) => `user${i}@example.com`);
    const message = (await build({ to }, clientThatFails))!;
    expect(message).toContain("40 recipients");
    expect(message).toContain("…");
    expect(message).not.toContain("user20@example.com");
  });
});

describe("campaign send prompt", () => {
  const build = confirmationFor("plunk_send_campaign")!;

  // The point of fetching: the recipient count comes from the API, not from
  // anything the model supplied, so the blast radius in the prompt is the true one.
  it("is grounded in what the API reports", async () => {
    const message = (await build(
      { id: "abc" },
      clientReturning({ success: true, data: { name: "Q3 Newsletter", subject: "What's new", totalRecipients: 14203 } }),
    ))!;
    expect(message).toContain("Q3 Newsletter");
    expect(message).toContain("What's new");
    expect(message).toContain("14,203 recipients");
    expect(message).toContain("cannot be undone");
  });

  it("says when a send is scheduled rather than immediate", async () => {
    const at = "2026-10-01T09:00:00Z";
    const message = (await build({ id: "abc", scheduledFor: at }, clientReturning({ success: true, data: { totalRecipients: 5 } })))!;
    expect(message).toContain(at);
    expect((await build({ id: "abc" }, clientReturning({ success: true, data: { totalRecipients: 5 } })))!).toContain("immediately");
  });

  // A confirmation prompt must never be the reason a call fails.
  it("still prompts when the campaign lookup fails", async () => {
    const message = await build({ id: "abc" }, clientThatFails);
    expect(message).toBeTruthy();
    expect(message).toContain("cannot be undone");
  });

  it("falls back to the audience type when no count is reported", async () => {
    const message = (await build({ id: "abc" }, clientReturning({ success: true, data: { audienceType: "SEGMENT" } })))!;
    expect(message).toContain("SEGMENT");
  });
});

describe("bulk prompts", () => {
  it("state the count and that it is irreversible", async () => {
    const cases: [string, Record<string, unknown>, string][] = [
      ["plunk_bulk_delete_campaigns", { ids: Array(250).fill("x") }, "250 campaigns"],
      ["plunk_bulk_delete_workflows", { ids: Array(3).fill("x") }, "3 workflows"],
      ["plunk_bulk_delete_templates", { ids: ["x"] }, "1 template"],
      ["plunk_bulk_delete_contacts", { contactIds: Array(1000).fill("x") }, "1,000 contacts"],
      ["plunk_bulk_unsubscribe_contacts", { contactIds: Array(12).fill("x") }, "12 contacts"],
    ];
    for (const [name, args, expected] of cases) {
      const message = (await confirmationFor(name)!(args, clientThatFails))!;
      expect(message, name).toContain(expected);
    }
  });

  it("uses the singular for one object", async () => {
    const message = (await confirmationFor("plunk_bulk_delete_campaigns")!(
      { ids: ["x"] },
      clientThatFails,
    ))!;
    expect(message).toContain("1 campaign?");
  });
});

describe("workflow prompts", () => {
  const workflow = (over: Record<string, unknown> = {}) =>
    clientReturning({
      name: "Welcome",
      enabled: true,
      allowReentry: false,
      throttle: null,
      steps: [{ type: "TRIGGER" }, { type: "SEND_EMAIL" }, { type: "DELAY" }, { type: "SEND_EMAIL" }],
      ...over,
    });
  const noEmail = { steps: [{ type: "TRIGGER" }, { type: "WEBHOOK" }] };
  const update = confirmationFor("plunk_update_workflow")!;

  it("asks before turning on a workflow that sends email", async () => {
    const message = (await update({ id: "w", enabled: true }, workflow({ enabled: false })))!;
    expect(message).toContain('Turn on workflow "Welcome"');
    expect(message).toContain("2 emails");
  });

  it("asks before widening a live one", async () => {
    expect(await update({ id: "w", triggerConfig: { eventName: "login" } }, workflow())).toContain('start on "login"');
    expect(await update({ id: "w", allowReentry: true }, workflow())).toContain("more than once");
    expect(await update({ id: "w", throttle: null }, workflow({ throttle: { window: "1h" } }))).toContain("how often");
  });

  it("does not ask when no more email can result", async () => {
    expect(await update({ id: "w", enabled: false }, clientThatFails)).toBeNull();
    expect(await update({ id: "w", name: "New name" }, clientThatFails)).toBeNull();
    expect(await update({ id: "w", enabled: true }, workflow())).toBeNull();
    expect(await update({ id: "w", enabled: true }, workflow({ enabled: false, ...noEmail }))).toBeNull();
    expect(await update({ id: "w", triggerConfig: { eventName: "x" } }, workflow({ enabled: false }))).toBeNull();
    expect(await update({ id: "w", throttle: "24h" }, workflow())).toBeNull();
  });

  it("asks before adding an email step to a live workflow, even one with no email yet", async () => {
    for (const name of ["plunk_add_workflow_step", "plunk_insert_workflow_step"]) {
      const build = confirmationFor(name)!;
      const step = { id: "w", type: "SEND_EMAIL", name: "Hello" };
      expect(await build(step, workflow(noEmail)), name).toContain("which is live");
      expect(await build(step, workflow({ enabled: false })), name).toBeNull();
      expect(await build({ ...step, type: "DELAY" }, workflow()), name).toBeNull();
    }
  });

  it("names the contact when starting a run", async () => {
    const start = confirmationFor("plunk_start_workflow_execution")!;
    const plunk = {
      get: async (path: string) =>
        path.startsWith("/contacts/")
          ? { email: "ada@example.com", data: { plan: "pro" } }
          : { name: "Welcome", enabled: true, steps: [{ type: "SEND_EMAIL" }] },
    } as unknown as PlunkClient;
    const message = (await start({ id: "w", contactId: "c" }, plunk))!;
    expect(message).toContain("ada@example.com");
    expect(message).toContain("1 email.");
    expect(await start({ id: "w", contactId: "c" }, workflow(noEmail))).toBeNull();
  });

  it("asks when the workflow cannot be read", async () => {
    expect(await update({ id: "w", enabled: true }, clientThatFails)).toContain("may send email");
    expect(await update({ id: "w", allowReentry: true }, clientThatFails)).toBeTruthy();
    expect(await confirmationFor("plunk_start_workflow_execution")!({ id: "w", contactId: "c" }, clientThatFails)).toContain("contact c");
    expect(await confirmationFor("plunk_add_workflow_step")!({ id: "w", type: "SEND_EMAIL", name: "Hi" }, clientThatFails)).toBeTruthy();
  });
});
