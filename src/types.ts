import type { z } from "zod";
import type { PlunkClient } from "./plunk.js";

/**
 * MCP tool annotations. Hints for the client, and — for `readOnlyHint` — the
 * gate that PLUNK_READ_ONLY enforces. One declaration, two consumers.
 */
export type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};

export type ToolDef = {
  name: string;
  /** Human-readable label shown by clients that render one. */
  title?: string;
  description: string;
  /**
   * Zod v4 object schema. The SDK reads `~standard.jsonSchema` off it to
   * advertise the tool in tools/list and validates incoming arguments against
   * it before the handler runs, so handlers receive parsed values.
   */
  schema: z.ZodType<any>;
  handler: (args: any, plunk: PlunkClient) => Promise<unknown>;
  /** Filled in centrally from the table in annotations.ts. */
  annotations?: ToolAnnotations;
  /**
   * Capability family this tool belongs to. At startup, the server probes one
   * endpoint per family; tools whose family 404s are hidden so Claude only
   * sees tools that work on the current Plunk instance.
   * "core" = always available (transactional, contacts, campaigns).
   */
  capability?:
    | "core"
    | "campaigns"
    | "templates"
    | "segments"
    | "workflows"
    | "events_read"
    | "domains"
    | "activity"
    | "analytics"
    | "uploads"
    | "contacts_bulk"
    | "contacts_fields"
    | "verify";
};

export const enc = (s: string) => encodeURIComponent(s);
