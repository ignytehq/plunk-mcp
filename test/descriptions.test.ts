import { describe as suite, expect, it } from "vitest";
import { allTools } from "../src/tools/index.js";
import { describe } from "../src/describe.js";

const NAMES = new Set(allTools.map((t) => t.name));

suite("description shape", () => {
  it("gives every tool a title", () => {
    const missing = allTools.filter((t) => !t.title?.trim()).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("keeps titles short enough to render as a label", () => {
    const tooLong = allTools
      .filter((t) => (t.title ?? "").length > 32)
      .map((t) => `${t.name}: "${t.title}"`);
    expect(tooLong).toEqual([]);
  });

  it("opens every description with its purpose", () => {
    const wrong = allTools
      .filter((t) => !t.description.startsWith("**Purpose:**"))
      .map((t) => t.name);
    expect(wrong).toEqual([]);
  });

  // The disambiguation line is the point of the whole rewrite: with 88 tools the
  // failure is picking the wrong one of four that sound alike.
  it("tells every tool apart from its neighbours", () => {
    const missing = allTools.filter((t) => !t.description.includes("**Not for:**")).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("says what every tool returns", () => {
    const missing = allTools.filter((t) => !t.description.includes("**Returns:**")).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("writes descriptions worth reading, not stubs", () => {
    const thin = allTools.filter((t) => t.description.length < 160).map((t) => t.name);
    expect(thin).toEqual([]);
  });
});

suite("cross-references", () => {
  const refs = allTools.flatMap((tool) =>
    [...tool.description.matchAll(/plunk_[a-z_]+/g)].map((m) => ({ from: tool.name, to: m[0] })),
  );

  it("mentions enough siblings to be useful", () => {
    expect(refs.length).toBeGreaterThan(80);
  });

  // A pointer to a tool that does not exist is worse than no pointer at all.
  it("only points at tools that exist", () => {
    const broken = refs.filter((r) => !NAMES.has(r.to)).map((r) => `${r.from} -> ${r.to}`);
    expect(broken).toEqual([]);
  });

  it("never sends a caller back to the tool they are already reading", () => {
    const selfRefs = allTools
      .filter((t) => {
        const notFor = t.description.split("**Not for:**")[1]?.split("**")[0] ?? "";
        // Whole tokens, not substrings: plunk_update_workflow is a prefix of
        // plunk_update_workflow_step, and pointing at the longer one is correct.
        const mentioned = [...notFor.matchAll(/plunk_[a-z_]+/g)].map((m) => m[0]);
        return mentioned.includes(t.name);
      })
      .map((t) => t.name);
    expect(selfRefs).toEqual([]);
  });

  it("points at the safer sibling from each destructive tool", () => {
    // Deleting when you meant to stop sending is the expensive mistake in this
    // API, so those pairs must be named explicitly.
    const pairs: [string, string][] = [
      ["plunk_delete_contact", "plunk_unsubscribe_contact"],
      ["plunk_bulk_delete_contacts", "plunk_bulk_unsubscribe_contacts"],
      ["plunk_delete_campaign", "plunk_cancel_campaign"],
      ["plunk_delete_workflow", "plunk_update_workflow"],
      ["plunk_send_campaign", "plunk_test_campaign"],
    ];
    for (const [from, to] of pairs) {
      const tool = allTools.find((t) => t.name === from)!;
      expect(tool.description, `${from} should point at ${to}`).toContain(to);
    }
  });
});

suite("describe()", () => {
  it("emits only the sections it was given", () => {
    const minimal = describe({ purpose: "Do a thing." });
    expect(minimal).toBe("**Purpose:** Do a thing.");
  });

  it("keeps sections in a stable order", () => {
    const full = describe({
      purpose: "P", notFor: "N", returns: "R", useWhen: "U", note: "X",
    });
    const order = [...full.matchAll(/\*\*(\w[\w ]*):\*\*/g)].map((m) => m[1]);
    expect(order).toEqual(["Purpose", "Not for", "Returns", "Use when", "Note"]);
  });
});
