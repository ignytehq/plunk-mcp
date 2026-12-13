import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const load = (env: Record<string, string>, argv: string[] = []) => loadConfig(env, argv);

describe("one project", () => {
  it("reads PLUNK_API_KEY and takes no project argument", () => {
    const c = load({ PLUNK_API_KEY: "sk_a", PLUNK_PUBLIC_KEY: "pk_a" });
    expect(c.multi).toBe(false);
    expect(c.projects).toEqual([{ slot: 0, apiKey: "sk_a", publicKey: "pk_a", name: undefined }]);
  });

  it("prefers PLUNK_MCP_API_KEY over PLUNK_API_KEY", () => {
    expect(load({ PLUNK_API_KEY: "sk_server", PLUNK_MCP_API_KEY: "sk_mine" }).projects[0].apiKey).toBe("sk_mine");
  });

  it("refuses a public key where the secret key belongs", () => {
    expect(() => load({ PLUNK_API_KEY: "pk_oops" })).toThrow(ConfigError);
  });

  it("refuses to start with no key at all", () => {
    expect(() => load({})).toThrow(/PLUNK_API_KEY_1/);
  });
});

describe("several projects", () => {
  it("collects numbered keys in order, with their public keys and names", () => {
    const c = load({
      PLUNK_API_KEY_2: "sk_two",
      PLUNK_API_KEY_1: "sk_one",
      PLUNK_PUBLIC_KEY_1: "pk_one",
      PLUNK_PROJECT_NAME_2: "Newsletter",
    });
    expect(c.multi).toBe(true);
    expect(c.projects).toEqual([
      { slot: 1, apiKey: "sk_one", publicKey: "pk_one", name: undefined },
      { slot: 2, apiKey: "sk_two", publicKey: undefined, name: "Newsletter" },
    ]);
  });

  it("allows gaps in the numbering", () => {
    expect(load({ PLUNK_API_KEY_1: "sk_a", PLUNK_API_KEY_5: "sk_b" }).projects.map((p) => p.slot)).toEqual([1, 5]);
  });

  it("is multi-project even with only one numbered key", () => {
    expect(load({ PLUNK_API_KEY_1: "sk_a" }).multi).toBe(true);
  });

  // A Plunk server's own PLUNK_API_KEY must never become an extra project.
  it("ignores a plain PLUNK_API_KEY once numbered keys exist, and says so", () => {
    const c = load({ PLUNK_API_KEY: "sk_server", PLUNK_API_KEY_1: "sk_a" });
    expect(c.projects.map((p) => p.apiKey)).toEqual(["sk_a"]);
    expect(c.warnings.join(" ")).toMatch(/ignored/);
  });

  it("refuses the single-project public key beside numbered keys", () => {
    expect(() => load({ PLUNK_API_KEY_1: "sk_a", PLUNK_PUBLIC_KEY: "pk_a" })).toThrow(/PLUNK_PUBLIC_KEY_<n>/);
  });

  it("names the numbered variable that holds a public key", () => {
    expect(() => load({ PLUNK_API_KEY_1: "sk_a", PLUNK_API_KEY_2: "pk_b" })).toThrow(/PLUNK_API_KEY_2/);
  });

  it("warns about a public key or name with no matching secret key", () => {
    const c = load({ PLUNK_API_KEY_1: "sk_a", PLUNK_PROJECT_NAME_3: "Orphan" });
    expect(c.warnings.join(" ")).toMatch(/PLUNK_PROJECT_NAME_3/);
  });

  it("skips empty numbered variables", () => {
    expect(load({ PLUNK_API_KEY_1: "sk_a", PLUNK_API_KEY_2: "  " }).projects).toHaveLength(1);
  });
});

describe("shared settings", () => {
  it("takes the API URL from the flag before the environment", () => {
    expect(load({ PLUNK_API_KEY: "sk_a", PLUNK_API_URL: "https://env" }, ["--api-url=https://flag"]).apiUrl).toBe(
      "https://flag",
    );
  });

  it("refuses a relative API URL", () => {
    expect(() => load({ PLUNK_API_KEY: "sk_a", PLUNK_API_URL: "plunk.example.com" })).toThrow(ConfigError);
  });

  it("reads read-only from the flag or the environment", () => {
    expect(load({ PLUNK_API_KEY: "sk_a" }, ["--read-only"]).readOnly).toBe(true);
    expect(load({ PLUNK_API_KEY: "sk_a", PLUNK_READ_ONLY: "yes" }).readOnly).toBe(true);
    expect(load({ PLUNK_API_KEY: "sk_a" }).readOnly).toBe(false);
  });
});

describe("HTTP settings", () => {
  const base = { PLUNK_API_KEY: "sk_a" };

  it("stays on stdio unless asked", () => {
    expect(loadConfig(base, []).http).toBeUndefined();
    expect(loadConfig({ ...base, PLUNK_MCP_TRANSPORT: "stdio" }, []).http).toBeUndefined();
  });

  it("defaults to loopback, port 3000 and /mcp, checking local Host names", () => {
    const http = loadConfig(base, ["--http"]).http!;
    expect(http).toMatchObject({ host: "127.0.0.1", port: 3000, path: "/mcp" });
    expect(http.allowedHosts).toContain("localhost");
  });

  it("normalises the path and takes listed hosts", () => {
    const http = loadConfig(
      { ...base, PLUNK_MCP_TRANSPORT: "http", PLUNK_MCP_PATH: "mcp/", PLUNK_MCP_ALLOWED_HOSTS: "Plunk.Example.com, other.example" },
      [],
    ).http!;
    expect(http.path).toBe("/mcp");
    expect(http.allowedHosts).toEqual(["plunk.example.com", "other.example"]);
  });

  it("refuses an unknown transport", () => {
    expect(() => loadConfig({ ...base, PLUNK_MCP_TRANSPORT: "sse" }, [])).toThrow(/stdio" or "http/);
  });

  it("allows a wide bind behind a declared authenticating proxy, warning when Host is unchecked", () => {
    const config = loadConfig(
      { ...base, PLUNK_MCP_TRANSPORT: "http", PLUNK_MCP_HOST: "0.0.0.0", PLUNK_MCP_AUTH_HANDLED_UPSTREAM: "true" },
      [],
    );
    expect(config.http!.allowedHosts).toEqual([]);
    expect(config.warnings.join(" ")).toMatch(/PLUNK_MCP_ALLOWED_HOSTS/);
  });

  it("refuses a short state secret", () => {
    expect(() => loadConfig({ ...base, PLUNK_MCP_TRANSPORT: "http", PLUNK_MCP_STATE_SECRET: "x" }, [])).toThrow(/32 bytes/);
  });
});
