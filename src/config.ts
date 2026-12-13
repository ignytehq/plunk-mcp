/**
 * Everything the server reads from its environment and command line, parsed
 * once and validated up front, so a misconfiguration fails at startup with one
 * clear message instead of on every tool call.
 *
 * Projects come in one of two shapes:
 *
 *   One project      PLUNK_API_KEY (or PLUNK_MCP_API_KEY), optional PLUNK_PUBLIC_KEY.
 *                    Tools take no `project` argument. This is the v2 setup, unchanged.
 *
 *   Several          PLUNK_API_KEY_1, PLUNK_API_KEY_2, … with optional
 *                    PLUNK_PUBLIC_KEY_<n> and PLUNK_PROJECT_NAME_<n> beside each.
 *                    Every tool then requires a `project` argument naming one.
 *
 * Numbered rather than named variables, so the documentation is the same for
 * everyone and a deployment's env file never has to encode project names.
 */

export type ProjectConfig = {
  /** The number from the variable name, or 0 for the single-project shape. */
  slot: number;
  apiKey: string;
  publicKey?: string;
  /** PLUNK_PROJECT_NAME_<n>, when set. Otherwise a label is detected at startup. */
  name?: string;
};

export type Config = {
  apiUrl?: string;
  projects: ProjectConfig[];
  /** True when the numbered variables are in use, even if only one is set. */
  multi: boolean;
  readOnly: boolean;
  allowUnconfirmed: boolean;
  /** Notes for stderr that do not stop startup. */
  warnings: string[];
};

export class ConfigError extends Error {}

const isTruthy = (v: string | undefined) =>
  Boolean(v) && ["1", "true", "yes", "on"].includes(v!.trim().toLowerCase());

const clean = (v: string | undefined) => v?.trim() || undefined;

const NUMBERED_KEY = /^PLUNK_API_KEY_(\d+)$/;

function checkSecret(value: string, variable: string): void {
  // Caught here rather than letting every tool 401 one call at a time.
  if (value.startsWith("pk_")) {
    throw new ConfigError(
      `${variable} is a public key (pk_*), but this server needs a secret key (sk_*). ` +
        `Public keys can only track events. Put the secret key in ${variable}, and the public key ` +
        `in the matching PLUNK_PUBLIC_KEY variable if you want event tracking in one request.`,
    );
  }
}

function checkPublic(value: string | undefined, variable: string): void {
  if (value && !value.startsWith("pk_")) {
    throw new ConfigError(`${variable} must be a public key (pk_*).`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv, argv: string[]): Config {
  const warnings: string[] = [];

  const urlFlag = argv.find((a) => a.startsWith("--api-url="))?.slice("--api-url=".length);
  const apiUrl = clean(urlFlag) ?? clean(env.PLUNK_MCP_API_URL) ?? clean(env.PLUNK_API_URL);
  if (apiUrl && !/^https?:\/\//.test(apiUrl)) {
    throw new ConfigError(`PLUNK_API_URL must be an absolute http(s) URL, received "${apiUrl}".`);
  }

  const numbered = Object.keys(env)
    .map((k) => NUMBERED_KEY.exec(k))
    .filter((m): m is RegExpExecArray => m !== null && Boolean(clean(env[m[0]])))
    .map((m) => Number(m[1]))
    .filter((n) => n > 0)
    .sort((a, b) => a - b);

  let projects: ProjectConfig[];

  if (numbered.length > 0) {
    // A self-hosted Plunk server's own environment carries a PLUNK_API_KEY that
    // belongs to its platform-notification project. Once numbered keys are in
    // use it is ignored, so that key can never slip in as an extra project.
    if (clean(env.PLUNK_API_KEY) || clean(env.PLUNK_MCP_API_KEY)) {
      warnings.push(
        "PLUNK_API_KEY / PLUNK_MCP_API_KEY are ignored because numbered PLUNK_API_KEY_<n> variables are set.",
      );
    }
    if (clean(env.PLUNK_PUBLIC_KEY)) {
      throw new ConfigError(
        "PLUNK_PUBLIC_KEY cannot be combined with numbered keys. Use PLUNK_PUBLIC_KEY_<n> beside each PLUNK_API_KEY_<n>.",
      );
    }
    projects = numbered.map((slot) => {
      const apiKey = clean(env[`PLUNK_API_KEY_${slot}`])!;
      const publicKey = clean(env[`PLUNK_PUBLIC_KEY_${slot}`]);
      checkSecret(apiKey, `PLUNK_API_KEY_${slot}`);
      checkPublic(publicKey, `PLUNK_PUBLIC_KEY_${slot}`);
      return { slot, apiKey, publicKey, name: clean(env[`PLUNK_PROJECT_NAME_${slot}`]) };
    });
    const orphans = Object.keys(env)
      .map((k) => /^PLUNK_(?:PUBLIC_KEY|PROJECT_NAME)_(\d+)$/.exec(k))
      .filter((m): m is RegExpExecArray => m !== null && !numbered.includes(Number(m[1])))
      .map((m) => m[0]);
    if (orphans.length > 0) {
      warnings.push(`Ignored because no matching PLUNK_API_KEY_<n> is set: ${orphans.join(", ")}.`);
    }
  } else {
    // PLUNK_MCP_API_KEY wins over PLUNK_API_KEY for the same reason as above:
    // on a Plunk server's host, PLUNK_API_KEY already means something else.
    const apiKey = clean(env.PLUNK_MCP_API_KEY) ?? clean(env.PLUNK_API_KEY);
    if (!apiKey) {
      throw new ConfigError(
        "No Plunk API key. Set PLUNK_API_KEY to a project's secret key (sk_*), from the Plunk " +
          "dashboard under Settings → API keys. For several projects, use PLUNK_API_KEY_1, " +
          "PLUNK_API_KEY_2 and so on instead.",
      );
    }
    const publicKey = clean(env.PLUNK_PUBLIC_KEY);
    checkSecret(apiKey, "PLUNK_API_KEY");
    checkPublic(publicKey, "PLUNK_PUBLIC_KEY");
    projects = [{ slot: 0, apiKey, publicKey, name: clean(env.PLUNK_PROJECT_NAME) }];
  }

  return {
    apiUrl,
    projects,
    multi: numbered.length > 0,
    readOnly: argv.includes("--read-only") || isTruthy(env.PLUNK_READ_ONLY),
    allowUnconfirmed: isTruthy(env.PLUNK_ALLOW_UNCONFIRMED_SENDS),
    warnings,
  };
}
