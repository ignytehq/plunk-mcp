import { describe, expect, it } from "vitest";
import { allTools } from "../src/tools/index.js";
import { contactsToCsv } from "../src/tools/contacts.js";
import { withoutBodies } from "../src/lists.js";

/**
 * What each changed tool actually sends to Plunk. These are the calls the
 * v0.20 API diff found broken or missing, checked against Plunk's own route
 * and schema definitions, so a regression shows up here rather than as a
 * silent 400 against a live server.
 */
type Call = { method: string; path: string; body?: unknown; extra?: unknown[] };

function fakePlunk(responses: Record<string, unknown> = {}, projectId?: string) {
  const calls: Call[] = [];
  const answer = (path: string) => responses[path.split("?")[0]] ?? {};
  const plunk: any = {
    calls,
    get: async (path: string) => (calls.push({ method: "GET", path }), answer(path)),
    post: async (path: string, body?: unknown, opts?: unknown) =>
      (calls.push({ method: "POST", path, body, extra: [opts] }), answer(path)),
    patch: async (path: string, body?: unknown) => (calls.push({ method: "PATCH", path, body }), answer(path)),
    delete: async (path: string) => (calls.push({ method: "DELETE", path }), answer(path)),
    upload: async (path: string, field: string, bytes: Uint8Array, filename: string, type: string) => (
      calls.push({ method: "UPLOAD", path, body: Buffer.from(bytes).toString("utf8"), extra: [field, filename, type] }),
      {}
    ),
    projectId: async () => projectId,
    hasPublicKey: () => false,
  };
  return plunk;
}

const tool = (name: string) => {
  const t = allTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

async function run(name: string, args: Record<string, unknown>, plunk = fakePlunk()) {
  const t = tool(name);
  await t.handler(t.schema.parse(args) as any, plunk);
  return plunk.calls as Call[];
}

describe("analytics (Plunk v0.20)", () => {
  it("uses only endpoints that exist in v0.20", () => {
    const gone = ["plunk_get_top_campaigns", "plunk_get_campaign_breakdown"];
    for (const name of gone) expect(allTools.some((t) => t.name === name)).toBe(false);
  });

  it("passes the shared window through as query parameters", async () => {
    const [call] = await run("plunk_get_analytics_overview", {
      from: "2026-11-01",
      to: "2026-12-01",
      tz: "America/New_York",
      stream: "CAMPAIGN",
    });
    expect(call.path).toBe("/analytics/overview?from=2026-11-01&to=2026-12-01&tz=America%2FNew_York&stream=CAMPAIGN");
  });

  it("asks the leaderboard for a kind", async () => {
    const [call] = await run("plunk_get_analytics_leaderboard", { kind: "workflows" });
    expect(call.path).toBe("/analytics/leaderboard?kind=workflows");
  });

  it("reads top events from /analytics/events", async () => {
    const [call] = await run("plunk_get_top_events", {});
    expect(call.path).toBe("/analytics/events");
  });
});

describe("bulk contact operations", () => {
  for (const [name, path] of [
    ["plunk_bulk_subscribe_contacts", "/contacts/bulk-subscribe"],
    ["plunk_bulk_unsubscribe_contacts", "/contacts/bulk-unsubscribe"],
    ["plunk_bulk_delete_contacts", "/contacts/bulk-delete"],
  ]) {
    it(`${name} sends mode "ids"`, async () => {
      const id = "3f1c4a52-8d0e-4b7a-9c61-2e5f8a9b0d13";
      const [call] = await run(name, { contactIds: [id] });
      expect(call).toMatchObject({ method: "POST", path, body: { mode: "ids", contactIds: [id] } });
    });
  }
});

describe("contact import", () => {
  it("uploads a CSV file in the multipart field Plunk reads", async () => {
    const [call] = await run("plunk_import_contacts", {
      contacts: [{ email: "a@example.com", subscribed: true, data: { plan: "pro" } }],
    });
    expect(call.method).toBe("UPLOAD");
    expect(call.path).toBe("/contacts/import");
    expect(call.extra).toEqual(["file", "contacts.csv", "text/csv"]);
    expect(call.body).toBe("email,subscribed,plan\r\na@example.com,true,pro\r\n");
  });

  it("passes CSV text through unchanged", async () => {
    const [call] = await run("plunk_import_contacts", { csv: "email\nb@example.com\n" });
    expect(call.body).toBe("email\nb@example.com\n");
  });

  it("refuses both or neither of contacts and csv", async () => {
    await expect(run("plunk_import_contacts", {})).rejects.toThrow(/exactly one/);
    await expect(
      run("plunk_import_contacts", { csv: "email\n", contacts: [{ email: "a@example.com" }] }),
    ).rejects.toThrow(/exactly one/);
  });

  it("quotes cells that need it and fills missing columns", () => {
    const csv = contactsToCsv([
      { email: "a@example.com", data: { note: 'says "hi", twice' } },
      { email: "b@example.com", data: { city: "Philadelphia" } },
    ]);
    expect(csv).toBe(
      'email,note,city\r\na@example.com,"says ""hi"", twice",\r\nb@example.com,,Philadelphia\r\n',
    );
  });

  it("never lets custom data shadow the email or subscribed columns", () => {
    const csv = contactsToCsv([{ email: "a@example.com", data: { Email: "x", SUBSCRIBED: "y" } }]);
    expect(csv.split("\r\n")[0]).toBe("email");
  });
});

describe("image upload", () => {
  it("decodes base64 and uploads it in the `image` field", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");
    const [call] = await run("plunk_upload_image", {
      filename: "x.png",
      contentType: "image/png",
      content: `data:image/png;base64,${png}`,
    });
    expect(call.method).toBe("UPLOAD");
    expect(call.extra).toEqual(["image", "x.png", "image/png"]);
  });
});

describe("activity feed", () => {
  it("sends types comma-separated and pages by cursor", async () => {
    const [call] = await run("plunk_get_activity", {
      types: ["email.opened", "email.clicked"],
      cursor: "abc",
      limit: 10,
    });
    expect(call.path).toBe("/activity?types=email.opened%2Cemail.clicked&limit=10&cursor=abc");
  });

  it("forwards limit and daysAhead to upcoming sends", async () => {
    const [call] = await run("plunk_list_upcoming_sends", { daysAhead: 7 });
    expect(call.path).toBe("/activity/upcoming?daysAhead=7");
  });
});

describe("domains", () => {
  it("lists the key's own project without asking for its id", async () => {
    const [call] = await run("plunk_list_domains", {});
    expect(call.path).toBe("/domains/project/current");
  });

  it("adds a domain to the key's own project, reading its id from the API", async () => {
    const calls = await run(
      "plunk_add_domain",
      { domain: "mail.example.com" },
      fakePlunk({}, "11111111-2222-4333-8444-555555555555"),
    );
    expect(calls.at(-1)).toMatchObject({
      path: "/domains",
      body: { projectId: "11111111-2222-4333-8444-555555555555", domain: "mail.example.com" },
    });
  });

  it("asks for the project id only when it cannot be read", async () => {
    await expect(run("plunk_add_domain", { domain: "mail.example.com" })).rejects.toThrow(/Pass projectId/);
  });
});

describe("scheduled email", () => {
  it("passes delivery through on a send", async () => {
    const [call] = await run("plunk_send_transactional", {
      to: "a@example.com",
      template: "3f1c4a52-8d0e-4b7a-9c61-2e5f8a9b0d13",
      delivery: { at: "2026-12-20T09:00:00-05:00", throttle: "24h" },
    });
    expect(call.body).toMatchObject({ delivery: { at: "2026-12-20T09:00:00-05:00", throttle: "24h" } });
  });

  it("reschedules with a delivery body and cancels by POST", async () => {
    const [moved] = await run("plunk_reschedule_email", { id: "e1", at: "2026-12-21T09:00:00Z" });
    expect(moved).toMatchObject({ method: "PATCH", path: "/emails/e1", body: { delivery: { at: "2026-12-21T09:00:00Z" } } });
    const [cancelled] = await run("plunk_cancel_email", { id: "e1" });
    expect(cancelled).toMatchObject({ method: "POST", path: "/emails/e1/cancel" });
  });
});

describe("list payloads", () => {
  it("drops HTML bodies from list rows and keeps paging fields", () => {
    const out = withoutBodies({ data: [{ id: "t1", name: "Welcome", body: "<html>…</html>" }], total: 41 }, "plunk_get_template") as any;
    expect(out.data).toEqual([{ id: "t1", name: "Welcome" }]);
    expect(out.total).toBe(41);
    expect(out.note).toMatch(/plunk_get_template/);
  });

  it("pages templates", async () => {
    const [call] = await run("plunk_list_templates", { page: 2, pageSize: 50 });
    expect(call.path).toBe("/templates?page=2&pageSize=50");
  });
});
