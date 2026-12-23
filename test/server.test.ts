import { describe, expect, it } from "vitest";
import { Session, expectStartupFailure, withSession } from "./helpers/session.js";
import { allTools, filterReadOnly } from "../src/tools/index.js";

const TOTAL = allTools.length;
const READABLE = filterReadOnly(allTools).length;

const BULK = {
  name: "plunk_bulk_delete_campaigns",
  args: { ids: ["11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"] },
  key: "confirm_plunk_bulk_delete_campaigns",
};

describe("tool registration", () => {
  it("advertises every tool with annotations", async () => {
    await withSession({}, async (s) => {
      const tools = await s.listTools();
      expect(tools).toHaveLength(TOTAL);
      expect(tools.filter((t) => !t.annotations)).toEqual([]);
      expect(tools.filter((t) => t.annotations.readOnlyHint === true)).toHaveLength(READABLE);
    });
  });

  // Read-only mode is enforced by registration, so the proof is absence from
  // the wire — not a refusal at call time.
  it("withholds mutating tools entirely in read-only mode", async () => {
    await withSession({ env: { PLUNK_READ_ONLY: "true" } }, async (s) => {
      const tools = await s.listTools();
      expect(tools).toHaveLength(READABLE);
      expect(tools.filter((t) => t.annotations.readOnlyHint !== true)).toEqual([]);
    });
  });

  it("accepts --read-only as well as the environment variable", async () => {
    await withSession({ args: ["--read-only"] }, async (s) => {
      expect(await s.listTools()).toHaveLength(READABLE);
    });
  });

  it("refuses a withheld tool by name in read-only mode", async () => {
    await withSession({ env: { PLUNK_READ_ONLY: "true" } }, async (s) => {
      const res = await s.callTool("plunk_send_campaign", { id: "abc" });
      const text = Session.text(res) + JSON.stringify(res.error ?? "");
      expect(text.toLowerCase()).toMatch(/not found|unknown|invalid/);
    });
  });

  it("serves 2025-era clients unchanged", async () => {
    await withSession({ era: "legacy" }, async (s) => {
      expect(await s.listTools()).toHaveLength(TOTAL);
    });
  });
});

describe("what the server says about itself", () => {
  it("gives the model instructions that only name real tools", async () => {
    await withSession({ era: "legacy" }, async (s) => {
      const { instructions, serverInfo, capabilities } = await s.initialize();
      expect(serverInfo.title).toBe("Plunk");
      expect(capabilities.tools.listChanged).toBe(false);
      const names = new Set(allTools.map((t) => t.name));
      const mentioned = instructions.match(/plunk_[a-z_]+/g);
      expect(mentioned.length).toBeGreaterThan(5);
      expect(mentioned.filter((n: string) => !names.has(n))).toEqual([]);
    });
  });

  it("says when it is read-only, without advice on sending", async () => {
    await withSession({ era: "legacy", env: { PLUNK_READ_ONLY: "true" } }, async (s) => {
      const { instructions } = await s.initialize();
      expect(instructions).toContain("read-only");
      expect(instructions).not.toContain("plunk_send_campaign");
    });
  });

  it("names the projects when there are several", async () => {
    await withSession(
      { era: "legacy", env: { PLUNK_API_KEY_1: "sk_a", PLUNK_API_KEY_2: "sk_b", PLUNK_PROJECT_NAME_2: "Newsletter" } },
      async (s) => {
        expect((await s.initialize()).instructions).toContain('"newsletter"');
      },
    );
  });
});

describe("confirmation gate — 2025-era clients", () => {
  it("runs the tool once the human accepts", async () => {
    await withSession(
      { era: "legacy", answer: { action: "accept", content: { confirm: true } } },
      async (s) => {
        const res = await s.callTool(BULK.name, BULK.args);
        expect(s.prompts[0]).toContain("2 campaigns");
        // The handler ran and failed at the unroutable URL — which is the proof
        // it ran at all.
        expect(Session.text(res)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
      },
    );
  });

  it("stops the call when the human declines", async () => {
    await withSession({ era: "legacy", answer: { action: "decline" } }, async (s) => {
      const res = await s.callTool(BULK.name, BULK.args);
      expect(s.prompts).toHaveLength(1);
      expect(Session.text(res)).toContain("Not confirmed");
      expect(res.result?.isError).toBe(true);
    });
  });

  it("refuses when the client cannot prompt at all", async () => {
    await withSession({ era: "legacy", capabilities: {} }, async (s) => {
      const res = await s.callTool(BULK.name, BULK.args);
      expect(s.prompts).toHaveLength(0);
      expect(Session.text(res)).toContain("cannot prompt");
      expect(Session.text(res)).toContain("PLUNK_ALLOW_UNCONFIRMED_SENDS");
    });
  });
});

describe("confirmation gate — modern clients", () => {
  it("returns input_required rather than acting", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const res = await s.callTool(BULK.name, BULK.args);
      expect(res.result?.resultType).toBe("input_required");
      const request = res.result.inputRequests[BULK.key];
      expect(request).toBeDefined();
      expect(request.params.message).toContain("2 campaigns");
      expect(s.prompts).toHaveLength(0); // pull-style, not push
    });
  });

  it("proceeds when the retry carries an acceptance", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const res = await s.answerTool(BULK.name, BULK.args, {
        [BULK.key]: { action: "accept", content: { confirm: true } },
      });
      expect(res.result?.resultType).not.toBe("input_required");
      expect(res.result?.inputRequests).toBeUndefined();
      expect(Session.text(res)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
    });
  });

  // A refusal must not be wearable-down by repetition.
  it("does not re-ask after a decline", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const res = await s.answerTool(BULK.name, BULK.args, { [BULK.key]: { action: "decline" } });
      expect(res.result?.resultType).not.toBe("input_required");
      expect(res.result?.inputRequests).toBeUndefined();
      expect(Session.text(res)).toContain("Not confirmed");
    });
  });

  it("rejects a malformed confirmation as a refusal", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const res = await s.answerTool(BULK.name, BULK.args, {
        [BULK.key]: { action: "accept", content: { confirm: "yes please" } },
      });
      expect(Session.text(res)).toContain("Not confirmed");
    });
  });

  // The model never writes inputResponses, but a client could replay one, or
  // the arguments could change between the question and the answer.
  it("refuses an acceptance that arrives without the question's state", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const res = await s.callTool(BULK.name, BULK.args, {
        [BULK.key]: { action: "accept", content: { confirm: true } },
      });
      expect(Session.text(res)).toContain("not asked for this call");
    });
  });

  it("accepts an approval only once", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const first = await s.callTool(BULK.name, BULK.args);
      const yes = { [BULK.key]: { action: "accept", content: { confirm: true } } };
      const used = await s.callTool(BULK.name, BULK.args, yes, first.result?.requestState);
      expect(Session.text(used)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
      const again = await s.callTool(BULK.name, BULK.args, yes, first.result?.requestState);
      expect(Session.text(again)).toContain("already used");
      expect(again.result?.isError).toBe(true);
    });
  });

  it("refuses an acceptance carried over to different arguments", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const first = await s.callTool(BULK.name, BULK.args);
      const other = { ...BULK.args, ids: [...(BULK.args as any).ids, "9c2f7b1e-4d3a-4e8b-a1f0-6b5c4d3e2f10"] };
      const res = await s.callTool(
        BULK.name,
        other,
        { [BULK.key]: { action: "accept", content: { confirm: true } } },
        first.result?.requestState,
      );
      expect(Session.text(res)).toContain("not asked for this call");
    });
  });

  it("rejects state that was tampered with", async () => {
    await withSession({ era: "modern" }, async (s) => {
      const first = await s.callTool(BULK.name, BULK.args);
      const state: string = first.result?.requestState;
      const forged = state.slice(0, -2) + (state.endsWith("AA") ? "BB" : "AA");
      const res = await s.callTool(
        BULK.name,
        BULK.args,
        { [BULK.key]: { action: "accept", content: { confirm: true } } },
        forged,
      );
      expect(Session.text(res)).toMatch(/Invalid or expired requestState/);
    });
  });
});

describe("confirmation gate — scope", () => {
  it("never prompts for a single-recipient send", async () => {
    await withSession(
      { era: "legacy", answer: { action: "accept", content: { confirm: true } } },
      async (s) => {
        await s.callTool("plunk_send_transactional", {
          to: "one@example.com", subject: "hi", body: "x",
        });
        expect(s.prompts).toHaveLength(0);
      },
    );
  });

  it("prompts for a multi-recipient send, with a preview", async () => {
    await withSession(
      { era: "legacy", answer: { action: "accept", content: { confirm: true } } },
      async (s) => {
        await s.callTool("plunk_send_transactional", {
          to: ["a@example.com", "b@example.com"], subject: "hi", body: "x",
        });
        expect(s.prompts[0]).toContain("2 recipients");
        expect(s.prompts[0]).toContain("a@example.com");
      },
    );
  });

  it("never prompts for a read-only tool", async () => {
    await withSession({ era: "legacy" }, async (s) => {
      await s.callTool("plunk_list_campaigns", {});
      expect(s.prompts).toHaveLength(0);
    });
  });

  it("bypasses the gate when explicitly allowed", async () => {
    await withSession(
      { era: "legacy", env: { PLUNK_ALLOW_UNCONFIRMED_SENDS: "true" } },
      async (s) => {
        const res = await s.callTool(BULK.name, BULK.args);
        expect(s.prompts).toHaveLength(0);
        expect(Session.text(res)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
      },
    );
  });

  it("warns on stderr when the gate is bypassed", async () => {
    await withSession({ env: { PLUNK_ALLOW_UNCONFIRMED_SENDS: "true" } }, async (s) => {
      await new Promise((r) => setTimeout(r, 120));
      expect(s.stderr).toContain("PLUNK_ALLOW_UNCONFIRMED_SENDS");
    });
  });
});

describe("startup validation", () => {
  it("requires an API key", async () => {
    const { code, stderr } = await expectStartupFailure({ PLUNK_API_KEY: "" });
    expect(code).toBe(1);
    expect(stderr).toContain("PLUNK_API_KEY");
  });

  it("rejects a public key in the secret slot", async () => {
    const { code, stderr } = await expectStartupFailure({ PLUNK_API_KEY: "pk_wrong" });
    expect(code).toBe(1);
    expect(stderr).toContain("public key");
    expect(stderr).toContain("sk_");
  });

  it("rejects a secret key in the public slot", async () => {
    const { code, stderr } = await expectStartupFailure({
      PLUNK_API_KEY: "sk_ok", PLUNK_PUBLIC_KEY: "sk_wrong",
    });
    expect(code).toBe(1);
    expect(stderr).toContain("PLUNK_PUBLIC_KEY");
  });

  it("rejects a relative API URL", async () => {
    const { code, stderr } = await expectStartupFailure({
      PLUNK_API_KEY: "sk_ok", PLUNK_API_URL: "plunk.example.com",
    });
    expect(code).toBe(1);
    expect(stderr).toContain("absolute");
  });

  it("prefers PLUNK_MCP_API_KEY over a colliding PLUNK_API_KEY", async () => {
    // The collision case: the ambient key is a public one, the MCP-specific key
    // is correct. Starting proves the override won.
    await withSession(
      { env: { PLUNK_API_KEY: "pk_belongs_to_the_api_server", PLUNK_MCP_API_KEY: "sk_ours" } },
      async (s) => {
        expect(await s.listTools()).toHaveLength(TOTAL);
      },
    );
  });
});

describe("several projects", () => {
  const MULTI = {
    PLUNK_API_KEY_1: "sk_one",
    PLUNK_API_KEY_2: "sk_two",
    PLUNK_PROJECT_NAME_2: "Newsletter",
  };

  it("adds a required project argument to every tool", async () => {
    await withSession({ env: MULTI }, async (s) => {
      const tools = await s.listTools();
      expect(tools).toHaveLength(TOTAL);
      const missing = tools.filter((t) => !t.inputSchema?.required?.includes("project"));
      expect(missing.map((t) => t.name)).toEqual([]);
      expect(JSON.stringify(tools[0].inputSchema.properties.project)).toContain("newsletter");
    });
  });

  it("takes no project argument with a single key", async () => {
    await withSession({}, async (s) => {
      const tools = await s.listTools();
      expect(tools.filter((t) => t.inputSchema?.properties?.project)).toEqual([]);
    });
  });

  it("refuses an unknown project and lists the valid ones", async () => {
    await withSession({ env: MULTI }, async (s) => {
      const res = await s.callTool("plunk_list_templates", { project: "nope" });
      expect(res.result?.isError).toBe(true);
      expect(Session.text(res)).toContain('Unknown project "nope"');
      expect(Session.text(res)).toContain("newsletter");
    });
  });

  it("accepts a project by number or by name", async () => {
    await withSession({ env: MULTI }, async (s) => {
      for (const project of [1, "2", "newsletter"]) {
        const res = await s.callTool("plunk_list_templates", { project });
        // Reached the handler, which failed at the unroutable URL.
        expect(Session.text(res)).toMatch(/fetch failed|ECONNREFUSED|connect/i);
      }
    });
  });

  it("names the project in a confirmation prompt", async () => {
    await withSession({ env: MULTI, era: "modern" }, async (s) => {
      const res = await s.callTool(BULK.name, { ...BULK.args, project: "newsletter" });
      expect(res.result.inputRequests[BULK.key].params.message).toMatch(/^\[newsletter\] /);
    });
  });
});
