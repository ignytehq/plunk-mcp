import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

const EventName = z.object({ eventName: z.string() });
const ContactRef = z.object({ contactId: z.string().describe("Contact UUID") });

export const eventTools: ToolDef[] = [
  {
    name: "plunk_list_events",
    description: "List recently tracked events.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events"),
  },
  {
    name: "plunk_get_event_stats",
    description: "Get aggregated stats per event name (counts, last fired, etc.).",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events/stats"),
  },
  {
    name: "plunk_list_event_names",
    description: "List the distinct event names that have been tracked.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events/names"),
  },
  {
    name: "plunk_get_contact_events",
    description: "List events for a specific contact (their event timeline).",
    schema: ContactRef,
    handler: ({ contactId }, plunk) => plunk.get(`/events/contact/${enc(contactId)}`),
  },
  {
    name: "plunk_get_event_usage",
    description: "Show where an event name is referenced (workflows, segments, campaigns).",
    schema: EventName,
    handler: ({ eventName }, plunk) => plunk.get(`/events/${enc(eventName)}/usage`),
  },
  {
    name: "plunk_delete_event",
    description: "Delete all events with the given name.",
    schema: EventName,
    handler: ({ eventName }, plunk) => plunk.delete(`/events/${enc(eventName)}`),
  },
];
