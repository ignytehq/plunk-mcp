import { describe, expect, it } from "vitest";
import * as z from "zod";
import { allTools } from "../src/tools/index.js";

/** Tools whose schema has an id-ish field, and a plausible value for it. */
const ID_FIELDS = ["id", "projectId", "contactId", "stepId", "transitionId", "executionId", "jobId"];

describe("identifier validation", () => {
  // Regression: zod 3's `.uuid()` accepted any 8-4-4-4-12 hex string. Zod 4's
  // `z.uuid()` enforces RFC 9562 version and variant bits, which would reject
  // real Plunk IDs that are not RFC-conformant. `z.guid()` is the faithful
  // equivalent, and every id-taking tool must use it.
  const nonRfcButWellFormed = "11111111-1111-1111-1111-111111111111";

  it("accepts a well-formed identifier that is not RFC-conformant", () => {
    expect(z.guid().safeParse(nonRfcButWellFormed).success).toBe(true);
  });

  it("still rejects something that is not an identifier at all", () => {
    expect(z.guid().safeParse("not-an-id").success).toBe(false);
  });

  it("accepts non-RFC identifiers in every tool that takes a list of them", () => {
    const bulk = [
      ["plunk_bulk_delete_campaigns", { ids: [nonRfcButWellFormed] }],
      ["plunk_bulk_delete_workflows", { ids: [nonRfcButWellFormed] }],
      ["plunk_bulk_delete_templates", { ids: [nonRfcButWellFormed] }],
      ["plunk_bulk_delete_contacts", { contactIds: [nonRfcButWellFormed] }],
      ["plunk_bulk_subscribe_contacts", { contactIds: [nonRfcButWellFormed] }],
      ["plunk_bulk_unsubscribe_contacts", { contactIds: [nonRfcButWellFormed] }],
    ] as const;

    for (const [name, args] of bulk) {
      const tool = allTools.find((t) => t.name === name)!;
      const result = tool.schema.safeParse(args);
      expect(result.success, `${name}: ${JSON.stringify(result.error?.issues?.[0])}`).toBe(true);
    }
  });

  it("accepts a non-RFC identifier wherever a single id is taken", () => {
    const failures: string[] = [];
    let covered = 0;
    for (const tool of allTools) {
      const shape = (tool.schema as any)?.shape;
      if (!shape) continue;
      const field = ID_FIELDS.find((f) => f in shape);
      if (!field) continue;
      covered++;
      // Fill every required field so only the id is under test.
      const args: Record<string, unknown> = {};
      for (const [key, sub] of Object.entries(shape as Record<string, z.ZodType>)) {
        if (ID_FIELDS.includes(key)) args[key] = nonRfcButWellFormed;
        else if (!sub.safeParse(undefined).success) args[key] = sampleFor(sub);
      }
      const result = tool.schema.safeParse(args);
      const idIssue = result.success
        ? null
        : result.error.issues.find((i) => ID_FIELDS.includes(String(i.path[0])));
      if (idIssue) failures.push(`${tool.name}.${String(idIssue.path[0])}: ${idIssue.message}`);
    }
    expect(failures).toEqual([]);
    // Guard against the loop silently matching nothing and passing vacuously.
    expect(covered).toBeGreaterThan(20);
  });
});

/** A minimal value satisfying a schema, for filling required siblings. */
function sampleFor(schema: z.ZodType): unknown {
  for (const candidate of ["x", 1, true, [], {}, ["x"]]) {
    if (schema.safeParse(candidate).success) return candidate;
  }
  return "x";
}

describe("advertised JSON Schema", () => {
  // Regression: the recursive filter tree was built with z.lazy, which
  // zod-to-json-schema could not represent — it published an empty schema, so
  // the model got no structure for the most complex input this server exposes.
  const recursive = [
    ["plunk_create_segment", "condition"],
    ["plunk_create_campaign", "audienceCondition"],
  ] as const;

  for (const [name, field] of recursive) {
    it(`${name}.${field} is a real schema, not 'any'`, () => {
      const tool = allTools.find((t) => t.name === name)!;
      const json = z.toJSONSchema(tool.schema as any, { io: "input" }) as any;
      const prop = json.properties?.[field];
      expect(prop, `${field} missing from advertised schema`).toBeDefined();
      // Either inlined structure or a $ref into $defs — never an empty object.
      const meaningful = Boolean(prop.$ref || prop.properties || prop.type);
      expect(meaningful, `${field} collapsed to an empty schema`).toBe(true);
    });
  }

  // The original bug collapsed the whole field. A subtler variant collapses only
  // the *nested* level, leaving the top looking healthy — so assert the
  // recursion is advertised, not just the outer object.
  it("advertises the nested level of the filter tree, not just the top", () => {
    for (const [name, field] of recursive) {
      const tool = allTools.find((t) => t.name === name)!;
      const json = z.toJSONSchema(tool.schema as any, { io: "input" }) as any;
      const deref = (node: any): any =>
        node?.$ref ? deref(json.$defs?.[String(node.$ref).split("/").pop()!]) : node;

      const condition = deref(json.properties?.[field]);
      const group = deref(condition?.properties?.groups?.items);
      const nested = group?.properties?.conditions;
      expect(nested, `${name}.${field}: groups[].conditions missing entirely`).toBeDefined();

      const resolved = deref(nested);
      const meaningful = Boolean(resolved?.properties?.logic || resolved?.properties?.groups);
      expect(
        meaningful,
        `${name}.${field}: nested conditions is untyped (${JSON.stringify(resolved)})`,
      ).toBe(true);
    }
  });

  it("round-trips a nested filter tree through the segment schema", () => {
    const tool = allTools.find((t) => t.name === "plunk_create_segment")!;
    const result = tool.schema.safeParse({
      name: "Power users",
      type: "DYNAMIC",
      condition: {
        logic: "AND",
        groups: [
          {
            filters: [{ field: "plan", operator: "equals", value: "pro" }],
            conditions: {
              logic: "OR",
              groups: [{ filters: [{ field: "seats", operator: "greaterThan", value: 5 }] }],
            },
          },
        ],
      },
    });
    expect(result.success, JSON.stringify((result as any).error?.issues?.[0])).toBe(true);
  });

  it("emits a usable input schema for every tool", () => {
    const broken: string[] = [];
    for (const tool of allTools) {
      try {
        const json = z.toJSONSchema(tool.schema as any, { io: "input" }) as any;
        if (json.type !== "object") broken.push(`${tool.name}: type=${json.type}`);
      } catch (err) {
        broken.push(`${tool.name}: ${(err as Error).message}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
