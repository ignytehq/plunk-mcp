import { describe, expect, it } from "vitest";
import { allTools, filterReadOnly } from "../src/tools/index.js";
import { TOOL_ANNOTATIONS, annotationsFor } from "../src/annotations.js";

describe("annotation table", () => {
  it("classifies every registered tool", () => {
    const missing = allTools.filter((t) => !(t.name in TOOL_ANNOTATIONS)).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("has no rows for tools that no longer exist", () => {
    const names = new Set(allTools.map((t) => t.name));
    const orphans = Object.keys(TOOL_ANNOTATIONS).filter((n) => !names.has(n));
    expect(orphans).toEqual([]);
  });

  it("attaches annotations to every tool at assembly", () => {
    expect(allTools.filter((t) => !t.annotations)).toEqual([]);
  });

  // The fail-closed default is the whole safety argument for the table: a tool
  // added without a row must be hidden by read-only mode, not exposed by it.
  it("defaults an unclassified tool to destructive", () => {
    const fallback = annotationsFor("plunk_some_tool_added_later");
    expect(fallback.readOnlyHint).toBe(false);
    expect(fallback.destructiveHint).toBe(true);
  });

  it("marks a read-only tool as non-destructive", () => {
    for (const t of allTools) {
      if (t.annotations?.readOnlyHint) {
        expect(t.annotations.destructiveHint, `${t.name} is read-only but destructive`).toBe(false);
      }
    }
  });

  it("marks every irreversible send as destructive", () => {
    for (const name of [
      "plunk_send_campaign",
      "plunk_send_transactional",
      "plunk_start_workflow_execution",
    ]) {
      const tool = allTools.find((t) => t.name === name)!;
      expect(tool.annotations?.destructiveHint, name).toBe(true);
      expect(tool.annotations?.readOnlyHint, name).toBe(false);
    }
  });
});

describe("read-only filter", () => {
  const readOnly = filterReadOnly(allTools);

  it("keeps only tools with no side effects", () => {
    expect(readOnly.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
  });

  it("withholds every mutating tool", () => {
    const names = new Set(readOnly.map((t) => t.name));
    for (const name of [
      "plunk_send_campaign",
      "plunk_send_transactional",
      "plunk_delete_contact",
      "plunk_bulk_delete_workflows",
      "plunk_add_domain",
      "plunk_delete_domain",
      "plunk_cancel_all_workflow_executions",
    ]) {
      expect(names.has(name), `${name} leaked into read-only mode`).toBe(false);
    }
  });

  it("still exposes the tools worth having in read-only mode", () => {
    const names = new Set(readOnly.map((t) => t.name));
    for (const name of [
      "plunk_list_contacts",
      "plunk_get_campaign_stats",
      "plunk_get_analytics_timeseries",
      "plunk_list_workflows",
      "plunk_verify_email",
    ]) {
      expect(names.has(name), `${name} should be available read-only`).toBe(true);
    }
  });

  // A structural check rather than a hand-kept list: a newly added delete/send
  // tool is caught even though nobody remembered to add it to a test. Tools are
  // named plunk_<verb>_<resource>, so the verb alone decides.
  const MUTATING_VERBS = new Set([
    "create", "update", "delete", "add", "remove", "send", "cancel", "subscribe",
    "unsubscribe", "import", "upload", "duplicate", "start", "compute", "refresh",
    "track", "bulk",
  ]);

  it("admits no tool whose verb implies a side effect", () => {
    const leaked = readOnly
      .map((t) => t.name)
      .filter((n) => MUTATING_VERBS.has(n.split("_")[1] ?? ""));
    expect(leaked).toEqual([]);
  });

  it("classifies every mutating verb as a write", () => {
    const misfiled = allTools
      .filter((t) => MUTATING_VERBS.has(t.name.split("_")[1] ?? ""))
      .filter((t) => t.annotations?.readOnlyHint === true)
      .map((t) => t.name);
    expect(misfiled).toEqual([]);
  });

  it("is a strict subset", () => {
    expect(readOnly.length).toBeGreaterThan(0);
    expect(readOnly.length).toBeLessThan(allTools.length);
  });
});
