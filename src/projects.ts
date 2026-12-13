import { z } from "zod";
import type { Config, ProjectConfig } from "./config.js";
import { PlunkClient } from "./plunk.js";
import type { ToolDef } from "./types.js";

export type Project = ProjectConfig & {
  /** What the `project` argument accepts for this project, besides its number. */
  label: string;
  /** Shown to the model beside the label, e.g. a verified sending domain. */
  detail?: string;
  client: PlunkClient;
};

/** Lowercase letters, digits and underscores: safe as an enum value and easy to type. */
export function toLabel(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "project"
  );
}

export class ProjectRegistry {
  readonly projects: Project[];

  constructor(
    readonly config: Config,
    makeClient: (p: ProjectConfig) => PlunkClient = (p) => new PlunkClient(p.apiKey, config.apiUrl, p.publicKey),
  ) {
    const used = new Set<string>();
    this.projects = config.projects.map((p) => {
      let label = p.name ? toLabel(p.name) : `project_${p.slot}`;
      // Two projects given the same name still need different labels.
      if (used.has(label)) label = `${label}_${p.slot}`;
      used.add(label);
      return { ...p, label, client: makeClient(p) };
    });
  }

  /**
   * Fills in `detail` with each project's verified sending domains, so the
   * model sees "1 (mail.example.com)" rather than a bare number when no
   * PLUNK_PROJECT_NAME_<n> was given. A key without domains:read, a slow
   * server or no verified domain just leaves the detail empty: this is a hint
   * and never holds up startup for long.
   */
  async describeProjects(timeoutMs = 3000): Promise<void> {
    if (!this.multi) return;
    await Promise.all(
      this.projects.map(async (p) => {
        const timeout = new Promise<undefined>((resolve) => {
          const timer: any = setTimeout(resolve, timeoutMs);
          timer.unref?.();
        });
        const lookup = p.client
          .get("/domains/project/current")
          .then((res) => {
            const rows = Array.isArray(res) ? res : [];
            const domains = rows.filter((d: any) => d?.verified && typeof d.domain === "string").map((d: any) => d.domain);
            return domains.length ? domains.join(", ") : undefined;
          })
          .catch(() => undefined);
        const detail = await Promise.race([lookup, timeout]);
        if (detail) p.detail = detail;
      }),
    );
  }

  get multi(): boolean {
    return this.config.multi;
  }

  /** The single project's client, for code that runs before any tool call. */
  get first(): Project {
    return this.projects[0];
  }

  /**
   * Accepts a project's label or its number, so `"2"`, `2` and `"newsletter"`
   * all reach the same project. Unknown values are refused with the valid
   * choices, which lets the model correct itself in one step.
   */
  resolve(value: unknown): Project {
    const asString = String(value ?? "").trim().toLowerCase();
    const found = this.projects.find((p) => p.label === asString || String(p.slot) === asString);
    if (!found) {
      throw new Error(`Unknown project "${String(value)}". Choose one of: ${this.choices()}.`);
    }
    return found;
  }

  /** `"1" (synoptro, synoptro.com), "2" (project_2)` — for prompts and errors. */
  choices(): string {
    return this.projects
      .map((p) => `"${p.label}" or ${p.slot}${p.detail ? ` (${p.detail})` : ""}`)
      .join("; ");
  }

  /**
   * Adds the required `project` argument to a tool's schema in multi-project
   * mode. Every tool takes it, so each call states which project it acts on and
   * there is no "current project" for the model to lose track of.
   */
  withProjectArgument(tool: ToolDef): ToolDef {
    if (!this.multi) {
      return tool;
    }
    const schema = (tool.schema as z.ZodObject<any>).extend({
      project: z
        .union([z.string(), z.number().int()])
        .describe(`Which Plunk project this acts on: ${this.choices()}.`),
    });
    return { ...tool, schema };
  }
}
