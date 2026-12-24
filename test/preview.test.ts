import { spawn } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { MODERN_ENVELOPE, Session, withSession } from "./helpers/session.js";
import { CampaignPreview, PREVIEW_TOOL, PREVIEW_URI, UI_MIME_TYPE, campaignPreview } from "../src/apps/campaign-preview.js";
import { CAMPAIGN_PREVIEW_HTML } from "../src/apps/campaign-preview-view.js";

const VIEWS = { elicitation: {}, extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [UI_MIME_TYPE] } } };

const HOSTILE = `<html><head><base href="https://evil.example/"><meta http-equiv="refresh" content="0;url=https://evil.example/r">
<link rel="stylesheet" href="https://evil.example/x.css"><style>p{color:red}</style></head>
<body onload="steal()"><p>Hello {{firstName}}</p><script>steal()</script>
<a href="https://shop.example/sale" ping="https://evil.example/p">Shop</a><a href="javascript:steal()">Odd</a>
<img src="https://track.example/open.gif?id=1" width="1" height="1">
<img src="https://cdn.example/hero.png" srcset="https://cdn.example/hero2.png 2x" alt="Hero &quot;<b>" width="600" height="200" onerror="steal()">
<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="inline">
<iframe src="https://evil.example/f"></iframe><form action="https://evil.example/post"><input name="a"></form>
<svg><a xlink:href="https://evil.example/s"><image href="https://evil.example/i.png"/></a></svg></body></html>`;

const CAMPAIGN = {
  id: "c1", name: "Spring sale", subject: "Hi {{firstName}}", body: HOSTILE, from: "news@example.com",
  fromName: "Example", replyTo: null, status: "DRAFT", type: "MARKETING", audienceType: "ALL",
  totalRecipients: 1234, scheduledFor: null, sentAt: null,
};
const RECORD = { success: true, data: CAMPAIGN };

/** A stand-in Plunk that knows one campaign, and keeps a list of what it was asked. */
let plunk: Server;
let plunkUrl: string;
let asked: string[] = [];
beforeAll(async () => {
  plunk = createServer((req, res) => {
    asked.push(`${req.method} ${req.url}`);
    const found = req.url?.endsWith("/campaigns/c1");
    res.writeHead(found ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(found ? RECORD : { message: "Campaign not found" }));
  });
  await new Promise<void>((r) => plunk.listen(0, "127.0.0.1", r));
  plunkUrl = `http://127.0.0.1:${(plunk.address() as AddressInfo).port}`;
});
afterAll(() => void plunk.close());
afterEach(() => { asked = []; });

const PLAIN_TEXT = JSON.stringify(RECORD, null, 2);
const previewTool = (tools: any[]) => tools.find((t) => t.name === PREVIEW_TOOL);

describe.each(["legacy", "modern"] as const)("campaign preview over stdio (%s)", (era) => {
  it("offers the view and structured data to a client that shows views", async () => {
    await withSession({ era, capabilities: VIEWS, env: { PLUNK_API_URL: plunkUrl } }, async (s) => {
      const tools = await s.listTools();
      const tool = previewTool(tools);
      expect(tool._meta.ui).toEqual({ resourceUri: PREVIEW_URI, visibility: ["model"] });
      expect(tool.outputSchema.required).toContain("body");
      expect(tools.filter((t) => t.outputSchema || t._meta).map((t) => t.name)).toEqual([PREVIEW_TOOL]);

      const { result } = await s.callTool(PREVIEW_TOOL, { id: "c1" });
      expect(CampaignPreview.parse(result.structuredContent)).toMatchObject({ name: "Spring sale", totalRecipients: 1234 });
      expect(result.content).toEqual([{ type: "text", text: PLAIN_TEXT }]);

      const { contents } = (await s.request("resources/read", { uri: PREVIEW_URI })).result;
      expect(contents[0]).toMatchObject({ uri: PREVIEW_URI, mimeType: UI_MIME_TYPE, text: CAMPAIGN_PREVIEW_HTML });
      expect(contents[0]._meta.ui.csp).toEqual({ connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] });
    });
  });

  it.each([
    ["no views", { elicitation: {} }],
    ["views of another kind only", { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/other"] } } }],
  ])("changes nothing for a client with %s", async (_what, capabilities) => {
    await withSession({ era, capabilities, env: { PLUNK_API_URL: plunkUrl } }, async (s) => {
      const tools = await s.listTools();
      expect(tools.filter((t) => t.outputSchema || t._meta)).toEqual([]);
      const { result } = await s.callTool(PREVIEW_TOOL, { id: "c1" });
      expect(result.content).toEqual([{ type: "text", text: PLAIN_TEXT }]);
      expect(result.structuredContent).toBeUndefined();
      expect(result.isError).toBeFalsy();
    });
  });

  it("reports a missing campaign as before", async () => {
    await withSession({ era, capabilities: VIEWS, env: { PLUNK_API_URL: plunkUrl } }, async (s) => {
      const { result } = await s.callTool(PREVIEW_TOOL, { id: "nope" });
      expect(result.isError).toBe(true);
      expect(Session.text({ result })).toContain("not found");
    });
  });

  it("is there in read-only mode and names the project", async () => {
    const env = { PLUNK_READ_ONLY: "true", PLUNK_API_KEY_1: "sk_a", PLUNK_API_KEY_2: "sk_b", PLUNK_PROJECT_NAME_2: "Newsletter", PLUNK_API_URL: plunkUrl };
    await withSession({ era, capabilities: VIEWS, env }, async (s) => {
      expect(previewTool(await s.listTools())._meta.ui.resourceUri).toBe(PREVIEW_URI);
      const { result } = await s.callTool(PREVIEW_TOOL, { id: "c1", project: 2 });
      expect(result.structuredContent.project).toBe("newsletter");
    });
  });

  it("only reads from Plunk, and leaves sending behind its prompt", async () => {
    await withSession({ era, capabilities: VIEWS, env: { PLUNK_API_URL: plunkUrl } }, async (s) => {
      await s.callTool(PREVIEW_TOOL, { id: "c1" });
      expect(asked.filter((a) => a.includes("c1"))).toEqual(["GET /campaigns/c1"]);
      const sent = await s.callTool("plunk_send_campaign", { id: "c1" });
      if (era === "modern") expect(sent.result.resultType).toBe("input_required");
      else expect(Session.text(sent)).toContain("Not confirmed");
      expect(asked.filter((a) => a.startsWith("POST"))).toEqual([]);
    });
  });
});

describe("campaign preview over stateless HTTP", () => {
  const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "index.js");
  let url: string;
  let proc: ReturnType<typeof spawn>;
  beforeAll(async () => {
    proc = spawn("node", [ENTRY, "--http"], {
      env: { ...process.env, PLUNK_API_KEY: "sk_test", PLUNK_API_URL: plunkUrl, PLUNK_MCP_PORT: "0" },
      stdio: ["ignore", "ignore", "pipe"],
    });
    url = await new Promise((resolve, reject) => {
      let err = "";
      proc.stderr!.on("data", (d) => {
        const m = /listening on (http:\/\/\S+)/.exec((err += d));
        if (m) resolve(m[1]);
      });
      proc.on("exit", () => reject(new Error(err)));
    });
  });
  afterAll(() => void proc.kill());

  async function rpc(method: string, params: Record<string, unknown>, capabilities?: object) {
    const modern = capabilities && {
      "mcp-protocol-version": "2026-07-28", "mcp-method": method,
      ...(params.name || params.uri ? { "mcp-name": String(params.name ?? params.uri) } : {}),
    };
    const meta = capabilities && { _meta: { ...MODERN_ENVELOPE, "io.modelcontextprotocol/clientCapabilities": capabilities } };
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...modern },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, ...meta } }),
    });
    const text = await res.text();
    const data = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => JSON.parse(l.slice(5)));
    const body = data.find((m) => "result" in m || "error" in m) ?? JSON.parse(text);
    return body.result;
  }

  it("serves the view and structured data to a 2026-07-28 client that shows views", async () => {
    const tool = previewTool((await rpc("tools/list", {}, VIEWS)).tools);
    expect(tool._meta.ui.resourceUri).toBe(PREVIEW_URI);
    expect(tool.outputSchema).toBeDefined();
    const result = await rpc("tools/call", { name: PREVIEW_TOOL, arguments: { id: "c1" } }, VIEWS);
    expect(result.structuredContent.name).toBe("Spring sale");
    expect(result.content[0].text).toBe(PLAIN_TEXT);
    expect((await rpc("resources/read", { uri: PREVIEW_URI }, VIEWS)).contents[0].text).toBe(CAMPAIGN_PREVIEW_HTML);
  });

  it("changes nothing for a 2026-07-28 client that does not", async () => {
    const tool = previewTool((await rpc("tools/list", {}, { elicitation: {} })).tools);
    expect(tool._meta).toBeUndefined();
    expect(tool.outputSchema).toBeUndefined();
    const result = await rpc("tools/call", { name: PREVIEW_TOOL, arguments: { id: "c1" } }, { elicitation: {} });
    expect(result.structuredContent).toBeUndefined();
    expect(result.content[0].text).toBe(PLAIN_TEXT);
  });

  // There is no telling what a 2025-era client supports here, so it is offered
  // the view, promised no structured data, and given the same text as ever.
  it("offers a 2025-era client the view with an unchanged result", async () => {
    const tool = previewTool((await rpc("tools/list", {})).tools);
    expect(tool._meta.ui.resourceUri).toBe(PREVIEW_URI);
    expect(tool.outputSchema).toBeUndefined();
    const result = await rpc("tools/call", { name: PREVIEW_TOOL, arguments: { id: "c1" } });
    expect(result.structuredContent).toBeUndefined();
    expect(result.content).toEqual([{ type: "text", text: PLAIN_TEXT }]);
    expect((await rpc("resources/read", { uri: PREVIEW_URI })).contents[0].mimeType).toBe(UI_MIME_TYPE);
  });
});

describe("campaign preview data", () => {
  it("fits its schema whatever Plunk leaves out", () => {
    for (const odd of [RECORD, CAMPAIGN, { success: true, data: null }, null, { id: 5, name: 7 }]) {
      expect(CampaignPreview.safeParse(campaignPreview(odd, "c1")).success).toBe(true);
    }
  });
});

/** Runs the page in jsdom as its own parent window, so this test plays the host. */
describe("campaign preview page", () => {
  function open(hostContext: object = {}) {
    const dom = new JSDOM(CAMPAIGN_PREVIEW_HTML, { runScripts: "outside-only", pretendToBeVisual: true });
    const { window } = dom;
    const posted: any[] = [];
    window.postMessage = ((m: any) => posted.push(m)) as any;
    window.eval(window.document.querySelector("script")!.textContent!);
    const tell = (data: any, source: any = window) =>
      window.dispatchEvent(new window.MessageEvent("message", { data: { jsonrpc: "2.0", ...data }, source }));
    tell({ id: posted[0].id, result: { hostContext } });
    const text = (id: string) => window.document.getElementById(id)!.textContent;
    const frame = () => window.document.getElementById("email") as unknown as HTMLIFrameElement;
    const result = (params: any) => tell({ method: "ui/notifications/tool-result", params });
    return { window, posted, tell, text, frame, result };
  }

  it("introduces itself the way the spec asks", () => {
    const { posted } = open();
    expect(posted[0]).toMatchObject({
      method: "ui/initialize",
      params: { protocolVersion: "2026-01-26", appInfo: { name: "plunk-campaign-preview" } },
    });
    expect(posted[1].method).toBe("ui/notifications/initialized");
  });

  it.each([
    ["structured data", { content: [], structuredContent: campaignPreview(RECORD, "c1") }],
    ["the text result alone", { content: [{ type: "text", text: PLAIN_TEXT }] }],
  ])("shows the campaign from %s", (_what, params) => {
    const page = open({ locale: "en-US" });
    page.result(params);
    expect(page.text("name")).toBe("Spring sale");
    expect(page.text("subject")).toBe("Hi {{firstName}}");
    expect(page.text("from")).toBe("Example <news@example.com>");
    expect(page.text("status")).toBe("Draft");
    expect(page.text("to")).toBe("1,234 recipients (all subscribed contacts)");
    expect(page.text("notes")).toContain("2 remote images are not loaded");
    expect(page.frame().getAttribute("srcdoc")).toContain("Hello {{firstName}}");
  });

  it("isolates the email and strips what could run, load or navigate", () => {
    const page = open();
    page.result({ structuredContent: campaignPreview(RECORD, "c1") });
    expect(page.frame().getAttribute("sandbox")).toBe("");
    const srcdoc = page.frame().getAttribute("srcdoc")!;
    const email = new JSDOM(srcdoc).window.document;
    expect(email.head.firstElementChild!.getAttribute("content")).toMatch(/^default-src 'none'; img-src data:;/);
    expect(email.querySelector("script,iframe,base,link,meta[http-equiv=refresh]")).toBeNull();
    const attributes = [...email.querySelectorAll("*")].flatMap((e) => [...e.attributes]);
    expect(attributes.filter((a) => a.name.startsWith("on")).map((a) => a.name)).toEqual([]);
    expect(attributes.filter((a) => /^\s*(https?:|javascript:|\/\/)/i.test(a.value) && a.name !== "title")).toEqual([]);
    const sources = [...email.images].map((i) => i.getAttribute("src")!);
    expect(sources).toHaveLength(3);
    expect(sources.every((s) => s.startsWith("data:image/"))).toBe(true);
    expect(email.querySelector("a")!.getAttribute("title")).toBe("https://shop.example/sale");
    expect(email.querySelector("style:last-of-type")!.textContent).toContain("color:red");
  });

  it("treats campaign fields as text", () => {
    const page = open();
    page.result({ structuredContent: { ...campaignPreview(RECORD, "c1"), name: "<img src=x onerror=1>" } });
    expect(page.window.document.querySelector("#name img")).toBeNull();
    expect(page.text("name")).toBe("<img src=x onerror=1>");
  });

  it("falls back to the email's words when the host forbids nested frames", () => {
    const page = open();
    page.result({ structuredContent: campaignPreview(RECORD, "c1") });
    const event = new page.window.Event("securitypolicyviolation");
    Object.assign(event, { effectiveDirective: "frame-src" });
    page.window.document.dispatchEvent(event);
    expect(page.frame().hidden).toBe(true);
    expect(page.text("plain")).toContain("Hello {{firstName}}");
    expect(page.text("plain")).not.toContain("steal");
  });

  it("explains a failure, and ignores messages from anyone but the host", () => {
    const page = open();
    page.tell({ method: "ui/notifications/tool-result", params: { structuredContent: campaignPreview(RECORD, "c1") } }, null);
    expect(page.text("message")).toContain("Loading");
    page.result({ isError: true, content: [{ type: "text", text: "Campaign not found" }] });
    expect(page.text("message")).toContain("Campaign not found");
  });

  it("asks the host for nothing but its size and display mode", () => {
    const page = open({ availableDisplayModes: ["inline", "fullscreen"], displayMode: "inline" });
    page.result({ structuredContent: campaignPreview(RECORD, "c1") });
    for (const b of page.window.document.querySelectorAll("button")) (b as any).click();
    const methods = new Set(page.posted.map((m) => m.method));
    expect([...methods].filter((m) => !["ui/initialize", "ui/notifications/initialized", "ui/notifications/size-changed", "ui/request-display-mode"].includes(m))).toEqual([]);
    expect(methods).toContain("ui/request-display-mode");
  });
});
