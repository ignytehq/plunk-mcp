import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";

const Id = z.object({ id: z.string().describe("Workflow UUID") });

const Throttle = z
  .union([
    z.string(),
    z.object({
      window: z.string().optional(),
      key: z
        .string()
        .max(255)
        .optional()
        .describe("A field that splits the limit, such as 'event.orgId', 'data.plan' or 'contact.email'."),
    }),
    z.null(),
  ])
  .optional()
  .describe(
    "Let a contact into this workflow at most once per window: a duration such as '24h' or '7d' (1 minute to 365 days), or {window, key} to count separately per value of a field. null turns it off. Needs allowReentry true.",
  );

const Create = z.object({
  name: z.string(),
  description: z.string().optional(),
  eventName: z.string().describe("Event that triggers the workflow (e.g. 'user-signup')."),
  allowReentry: z.boolean().optional().describe("Allow a contact to enter the workflow more than once."),
  enabled: z.boolean().optional(),
  throttle: Throttle,
});

const Update = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  triggerType: z.enum(["EVENT", "MANUAL"]).optional().describe("EVENT: triggered by track_event. MANUAL: started via plunk_start_workflow_execution."),
  triggerConfig: z.record(z.string(), z.any()).optional(),
  enabled: z.boolean().optional(),
  allowReentry: z.boolean().optional(),
  throttle: Throttle,
});

const AddStep = z.object({
  id: z.string().describe("Workflow UUID"),
  type: z.enum([
    "TRIGGER",
    "SEND_EMAIL",
    "DELAY",
    "WAIT_FOR_EVENT",
    "CONDITION",
    "EXIT",
    "WEBHOOK",
    "UPDATE_CONTACT",
  ]).describe(
    "Step type. TRIGGER = entry point (auto-created with workflow). SEND_EMAIL = send a templated email. DELAY = wait X time. WAIT_FOR_EVENT = wait for a specific event with timeout. CONDITION = if/else branching. EXIT = early exit. WEBHOOK = call an external URL. UPDATE_CONTACT = update contact fields.",
  ),
  name: z.string(),
  position: z.record(z.string(), z.any()).describe("UI position (e.g. {x, y})"),
  config: z.record(z.string(), z.any()).describe(
    "Step-type-specific config. SEND_EMAIL: { templateId, recipient: { type: 'CONTACT' | 'CUSTOM', customEmail? } }. DELAY: { amount, unit: 'minutes'|'hours'|'days' } (max 365 days). WAIT_FOR_EVENT: { eventName, timeout? }. CONDITION: { field, operator, value? } or multi-branch shape. WEBHOOK: { url, method, headers?, body? } — url/headers/body support template variable interpolation (e.g. {{contact.email}}). UPDATE_CONTACT: { updates?: {...}, subscriptionAction?: 'none'|'subscribe'|'unsubscribe' } — subscriptionAction lets a workflow change subscription state; at least one of updates or subscriptionAction is required.",
  ),
  templateId: z.guid().optional().describe("Email template UUID, for SEND_EMAIL steps."),
  autoConnect: z.boolean().optional(),
});

const UpdateStep = z.object({
  id: z.string().describe("Workflow UUID"),
  stepId: z.string().describe("Step UUID"),
  name: z.string().optional(),
  position: z.record(z.string(), z.any()).optional(),
  config: z.record(z.string(), z.any()).optional(),
  templateId: z.guid().nullable().optional(),
});

const StepRef = z.object({
  id: z.string().describe("Workflow UUID"),
  stepId: z.string().describe("Step UUID"),
});

const AddTransition = z.object({
  id: z.string().describe("Workflow UUID"),
  fromStepId: z.guid(),
  toStepId: z.guid(),
  condition: z.record(z.string(), z.any()).optional(),
  priority: z.number().int().optional(),
});

const TransitionRef = z.object({
  id: z.string().describe("Workflow UUID"),
  transitionId: z.string().describe("Transition UUID"),
});

const BulkDelete = z.object({
  ids: z.array(z.guid()).min(1).max(1000).describe("Workflow UUIDs to delete (up to 1000)."),
});

const StartExecution = z.object({
  id: z.string().describe("Workflow UUID"),
  contactId: z.guid(),
  context: z.record(z.string(), z.any()).optional(),
});

const ExecutionRef = z.object({
  id: z.string().describe("Workflow UUID"),
  executionId: z.string().describe("Execution UUID"),
});

const InsertStep = AddStep.omit({ autoConnect: true }).extend({
  transitionId: z.string().describe(
    "The connection to insert into. Get it from plunk_get_workflow.",
  ),
});

export const workflowTools: ToolDef[] = [
  {
    name: "plunk_list_workflows",
    title: "List workflows",
    description: describe({
      purpose:
        "List automation workflows with their names, triggers and enabled state.",
      notFor:
        "What is currently running inside one — that is plunk_list_workflow_executions.",
      returns:
        "All workflows with ids, triggers and status.",
      useWhen:
        "You need a workflow id, or the user asks what automations exist and which are live.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/workflows"),
  },
  {
    name: "plunk_list_workflow_fields",
    title: "List workflow fields",
    description: describe({
      purpose:
        "List the fields available to workflow conditions and template interpolation.",
      notFor:
        "Contact custom fields in general, which is plunk_list_contact_fields.",
      returns:
        "The field names usable inside workflow steps and conditions.",
      useWhen:
        "Before writing a workflow condition or a step that interpolates values, so the reference resolves.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/workflows/fields"),
  },
  {
    name: "plunk_get_workflow",
    title: "Get workflow",
    description: describe({
      purpose:
        "Fetch one workflow in full: its trigger, every step, and the transitions connecting them.",
      notFor:
        "Its run history, which is plunk_list_workflow_executions.",
      returns:
        "The complete workflow graph.",
      useWhen:
        "Always, before editing a workflow. Steps and transitions reference each other by id, and you need the current graph to change it safely.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/workflows/${enc(id)}`),
  },
  {
    name: "plunk_create_workflow",
    title: "Create workflow",
    description: describe({
      purpose:
        "Create a workflow with its trigger. Steps and transitions are added afterwards.",
      notFor:
        "A finished automation in one call. A usable workflow needs plunk_add_workflow_step and plunk_add_workflow_transition after this.",
      returns:
        "The created workflow including its id.",
      useWhen:
        "Starting a new automation. Create it, add steps, connect them, then enable it.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/workflows", args),
  },
  {
    name: "plunk_update_workflow",
    title: "Update workflow",
    description: describe({
      purpose:
        "Change a workflow's name, trigger or enabled state.",
      notFor:
        "Changing what the workflow does — that is plunk_update_workflow_step and the transition tools.",
      returns:
        "The updated workflow.",
      useWhen:
        "Enabling or disabling an automation, or changing what sets it off.",
      note:
        "Enabling a workflow makes it live: matching contacts begin entering it, and steps that send mail will send. For a workflow that sends email, enabling it or widening who enters it asks for confirmation.",
    }),
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/workflows/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_workflow",
    title: "Delete workflow",
    description: describe({
      purpose:
        "Permanently delete a workflow, its steps and its execution history.",
      notFor:
        "Stopping it temporarily — set enabled to false via plunk_update_workflow, which is reversible.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "An automation is genuinely retired. Contacts partway through it are dropped.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/workflows/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_workflow",
    title: "Duplicate workflow",
    description: describe({
      purpose:
        "Copy a workflow with all its steps and transitions into a new one.",
      notFor:
        "Editing the original, which is plunk_update_workflow.",
      returns:
        "The new copy including its own id.",
      useWhen:
        "Reworking an automation without disturbing the one currently running.",
      note:
        "The copy is created disabled and with no execution state, so it cannot start sending by accident.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/workflows/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_workflows",
    title: "Bulk delete workflows",
    description: describe({
      purpose:
        "Permanently delete up to 1000 workflows, including their execution histories.",
      notFor:
        "A single workflow, which is plunk_delete_workflow.",
      returns:
        "The outcome of the batch.",
      useWhen:
        "Clearing out abandoned automations.",
      note:
        "Asks for confirmation before running.",
    }),
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/workflows/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_add_workflow_step",
    title: "Add workflow step",
    description: describe({
      purpose:
        "Add a step to a workflow — send an email, wait, branch on a condition, call a webhook, or update the contact.",
      notFor:
        "Slotting a step between two that are already connected — plunk_insert_workflow_step does that in one call and rewires both sides. A step added here is orphaned until plunk_add_workflow_transition wires it in.",
      returns:
        "The created step including its id, needed for transitions.",
      useWhen:
        "Building out what an automation does, one step at a time.",
      note:
        "DELAY is capped at 365 days. WEBHOOK url, headers and body interpolate template variables. UPDATE_CONTACT accepts subscriptionAction to change subscription state as part of the step. Adding a SEND_EMAIL step to an enabled workflow asks for confirmation.",
    }),
    schema: AddStep,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/steps`, body),
  },
  {
    name: "plunk_update_workflow_step",
    title: "Update workflow step",
    description: describe({
      purpose:
        "Change an existing step's configuration or position.",
      notFor:
        "Changing which step follows which — that is the transition tools.",
      returns:
        "The updated step.",
      useWhen:
        "Adjusting a delay, swapping the template a send step uses, or fixing a condition.",
      note:
        "Editing a step in an enabled workflow affects contacts already partway through it.",
    }),
    schema: UpdateStep,
    handler: ({ id, stepId, ...body }, plunk) => plunk.patch(`/workflows/${enc(id)}/steps/${enc(stepId)}`, body),
  },
  {
    name: "plunk_delete_workflow_step",
    title: "Delete workflow step",
    description: describe({
      purpose:
        "Remove one step from a workflow.",
      notFor:
        "Deleting the whole workflow, which is plunk_delete_workflow.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "Removing a step from the graph.",
      note:
        "Transitions into and out of this step are left dangling. Fetch the workflow with plunk_get_workflow afterwards and reconnect the graph, or contacts will stall where the step used to be.",
    }),
    schema: StepRef,
    handler: ({ id, stepId }, plunk) => plunk.delete(`/workflows/${enc(id)}/steps/${enc(stepId)}`),
  },
  {
    name: "plunk_add_workflow_transition",
    title: "Connect workflow steps",
    description: describe({
      purpose:
        "Connect one step to another, defining what happens next and under which condition.",
      notFor:
        "Creating the steps themselves, which is plunk_add_workflow_step. Both ends must exist first.",
      returns:
        "The created transition including its id.",
      useWhen:
        "Wiring a newly added step into the workflow, or branching on a condition.",
    }),
    schema: AddTransition,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/transitions`, body),
  },
  {
    name: "plunk_insert_workflow_step",
    title: "Insert step into a connection",
    description: describe({
      purpose:
        "Add a step in the middle of an existing connection, so A to B becomes A to the new step to B, with both connections rewired for you.",
      notFor:
        "Adding a step at the end or start of a branch — plunk_add_workflow_step plus plunk_add_workflow_transition is the way to do that.",
      returns: "The created step including its id.",
      useWhen:
        "Slotting a step into a workflow that already runs. This is safer than deleting a connection and rebuilding it by hand, because the graph is never left broken partway through.",
      note:
        "Plunk validates the resulting connections, so a change that would strand contacts is rejected rather than half-applied.",
    }),
    schema: InsertStep,
    handler: ({ id, transitionId, ...body }, plunk) =>
      plunk.post(`/workflows/${enc(id)}/transitions/${enc(transitionId)}/insert-step`, body),
  },
  {
    name: "plunk_delete_workflow_transition",
    title: "Disconnect workflow steps",
    description: describe({
      purpose:
        "Remove a connection between two steps.",
      notFor:
        "Deleting either step, which is plunk_delete_workflow_step.",
      returns:
        "Confirmation of the deletion.",
      useWhen:
        "Rerouting a workflow. Removing a transition can strand the steps downstream of it, so check the graph afterwards.",
    }),
    schema: TransitionRef,
    handler: ({ id, transitionId }, plunk) => plunk.delete(`/workflows/${enc(id)}/transitions/${enc(transitionId)}`),
  },
  {
    name: "plunk_start_workflow_execution",
    title: "Start workflow for a contact",
    description: describe({
      purpose:
        "Put one contact into a workflow immediately, without waiting for its trigger to fire.",
      notFor:
        "Testing what a workflow does. This is a real run against a real contact, and steps that send mail will send it.",
      returns:
        "The created execution including its id.",
      useWhen:
        "A contact should go through an automation that its trigger would not catch.",
      note:
        "Asks for confirmation when the workflow sends email. Irreversible once mail goes out. Cancel with plunk_cancel_workflow_execution, which only stops steps that have not run yet.",
    }),
    schema: StartExecution,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/executions`, body),
  },
  {
    name: "plunk_list_workflow_executions",
    title: "List workflow runs",
    description: describe({
      purpose:
        "List runs of a workflow: which contacts are in it, where they have reached, and which have finished.",
      notFor:
        "The workflow's definition, which is plunk_get_workflow.",
      returns:
        "Executions with their contacts, states and current steps.",
      useWhen:
        "Checking whether an automation is working, or how many people are partway through it.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/workflows/${enc(id)}/executions`),
  },
  {
    name: "plunk_get_workflow_execution",
    title: "Get workflow run",
    description: describe({
      purpose:
        "Fetch one execution in detail: the steps taken, the current position and what is scheduled next.",
      notFor:
        "A list of runs, which is plunk_list_workflow_executions.",
      returns:
        "The full execution record.",
      useWhen:
        "Working out why one specific contact is stuck, or what they have already been sent.",
    }),
    schema: ExecutionRef,
    handler: ({ id, executionId }, plunk) => plunk.get(`/workflows/${enc(id)}/executions/${enc(executionId)}`),
  },
  {
    name: "plunk_cancel_workflow_execution",
    title: "Cancel workflow run",
    description: describe({
      purpose:
        "Stop one contact's run of a workflow. Mail already sent cannot be recalled.",
      notFor:
        "Stopping the workflow for everyone, which is plunk_cancel_all_workflow_executions, or disabling it via plunk_update_workflow.",
      returns:
        "Confirmation of the cancellation.",
      useWhen:
        "One contact should not continue — they replied, unsubscribed, or entered by mistake.",
    }),
    schema: ExecutionRef,
    handler: ({ id, executionId }, plunk) => plunk.delete(`/workflows/${enc(id)}/executions/${enc(executionId)}`),
  },
  {
    name: "plunk_cancel_all_workflow_executions",
    title: "Cancel all workflow runs",
    description: describe({
      purpose:
        "Stop every in-flight run of a workflow at once.",
      notFor:
        "Preventing new entries. Disable the workflow with plunk_update_workflow, or contacts will keep entering after this.",
      returns:
        "The number of executions cancelled.",
      useWhen:
        "An automation is misbehaving and everyone in it should stop where they are.",
      note:
        "Contacts stop mid-flow and scheduled steps do not run. Asks for confirmation before running.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/workflows/${enc(id)}/executions/cancel-all`),
  },
];
