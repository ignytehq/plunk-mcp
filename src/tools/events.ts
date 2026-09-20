import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";

const EventName = z.object({ eventName: z.string() });
const ContactRef = z.object({ contactId: z.string().describe("Contact UUID") });

export const eventTools: ToolDef[] = [
  {
    name: "plunk_list_events",
    title: "List events",
    description: describe({
      purpose:
        "List event records across the project — what fired, for whom, and when.",
      notFor:
        "The distinct set of event names (plunk_list_event_names), or one contact's history (plunk_get_contact_events).",
      returns:
        "Event records.",
      useWhen:
        "Investigating what has actually been tracked, rather than what could be.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events"),
  },
  {
    name: "plunk_get_event_stats",
    title: "Event stats",
    description: describe({
      purpose:
        "Aggregate statistics across tracked events.",
      notFor:
        "A ranking of the busiest events, which is plunk_get_top_events.",
      returns:
        "Aggregate event figures.",
      useWhen:
        "Summarising event volume for the project.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events/stats"),
  },
  {
    name: "plunk_list_event_names",
    title: "List event names",
    description: describe({
      purpose:
        "List the distinct event names that have been tracked, which are the valid values for workflow triggers and segment filters.",
      notFor:
        "Delivery activity types like open and bounce — those are plunk_list_activity_types.",
      returns:
        "The distinct event names in use.",
      useWhen:
        "Before building a workflow trigger or an event-based segment filter, so the name used is one that actually fires.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/events/names"),
  },
  {
    name: "plunk_get_contact_events",
    title: "Contact event history",
    description: describe({
      purpose:
        "List every event recorded for one contact, in order.",
      notFor:
        "Delivery activity for that contact — opens and clicks live in plunk_get_activity.",
      returns:
        "That contact's event history.",
      useWhen:
        "Working out why a contact did or did not enter a workflow or segment.",
    }),
    schema: ContactRef,
    handler: ({ contactId }, plunk) => plunk.get(`/events/contact/${enc(contactId)}`),
  },
  {
    name: "plunk_get_event_usage",
    title: "Event usage",
    description: describe({
      purpose:
        "Show where an event name is referenced — which workflows trigger on it and which segments filter by it.",
      notFor:
        "How often it fired, which is plunk_get_event_stats or plunk_get_top_events.",
      returns:
        "The workflows and segments referencing this event.",
      useWhen:
        "Before deleting or renaming an event, to see what would break.",
    }),
    schema: EventName,
    handler: ({ eventName }, plunk) => plunk.get(`/events/${enc(eventName)}/usage`),
  },
  {
    name: "plunk_delete_event",
    title: "Delete event",
    description: describe({
      purpose:
        "Delete an event and its recorded history from the project.",
      notFor:
        "Removing one contact's event record. This removes the event across the project.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "An event name was created in error and nothing references it. Check plunk_get_event_usage first — workflows and segments that trigger on it will stop working.",
    }),
    schema: EventName,
    handler: ({ eventName }, plunk) => plunk.delete(`/events/${enc(eventName)}`),
  },
];
