import type { z } from "zod";
import type { PlunkClient } from "./plunk.js";

export type ToolDef = {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  handler: (args: any, plunk: PlunkClient) => Promise<unknown>;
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
