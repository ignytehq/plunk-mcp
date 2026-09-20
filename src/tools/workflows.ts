import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

const Id = z.object({ id: z.string().describe("Workflow UUID") });

const Create = z.object({
  name: z.string(),
  description: z.string().optional(),
  eventName: z.string().describe("Event that triggers the workflow (e.g. 'user-signup')."),
  allowReentry: z.boolean().optional().describe("Allow a contact to enter the workflow more than once."),
  enabled: z.boolean().optional(),
});

const Update = z.object({
  id: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  triggerType: z.enum(["EVENT", "MANUAL", "SCHEDULE"]).optional().describe("EVENT: triggered by track_event. MANUAL: started via plunk_start_workflow_execution. SCHEDULE: runs on a cron schedule."),
  triggerConfig: z.record(z.string(), z.any()).optional(),
  enabled: z.boolean().optional(),
  allowReentry: z.boolean().optional(),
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
    "Step-type-specific config. SEND_EMAIL: { templateId, recipient: { type: 'CONTACT' | 'CUSTOM', customEmail? } }. DELAY: { amount, unit: 'minutes'|'hours'|'days' } (max 365 days). WAIT_FOR_EVENT: { eventName, timeout? }. CONDITION: { field, operator, value? } or multi-branch shape. WEBHOOK: { url, method, headers?, body? } — url/headers/body support template variable interpolation (e.g. {{contact.email}}) on v0.12+. UPDATE_CONTACT: { updates?: {...}, subscriptionAction?: 'none'|'subscribe'|'unsubscribe' } — subscriptionAction lets a workflow change subscription state; at least one of updates or subscriptionAction is required.",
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

export const workflowTools: ToolDef[] = [
  {
    name: "plunk_list_workflows",
    description: "List all workflows.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/workflows"),
  },
  {
    name: "plunk_list_workflow_fields",
    description: "List filter fields available for use in workflow conditions.",
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/workflows/fields"),
  },
  {
    name: "plunk_get_workflow",
    description: "Get a workflow (with its steps and transitions) by UUID.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/workflows/${enc(id)}`),
  },
  {
    name: "plunk_create_workflow",
    description: "Create a new workflow that triggers on the given event name. Add steps and transitions afterwards.",
    schema: Create,
    handler: (args, plunk) => plunk.post("/workflows", args),
  },
  {
    name: "plunk_update_workflow",
    description: "Update workflow metadata or trigger config.",
    schema: Update,
    handler: ({ id, ...body }, plunk) => plunk.patch(`/workflows/${enc(id)}`, body),
  },
  {
    name: "plunk_delete_workflow",
    description: "Delete a workflow.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/workflows/${enc(id)}`),
  },
  {
    name: "plunk_duplicate_workflow",
    description: "Duplicate a workflow. The copy is always created disabled with no execution state.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/workflows/${enc(id)}/duplicate`),
  },
  {
    name: "plunk_bulk_delete_workflows",
    description: "Delete up to 1000 workflows in a single atomic call (Plunk v0.12+). Ownership check, active-execution guard, and delete run in one Prisma transaction — no partial deletes.",
    schema: BulkDelete,
    handler: (args, plunk) => plunk.post(`/workflows/bulk-update`, { ...args, delete: true }),
  },
  {
    name: "plunk_add_workflow_step",
    description: "Add a step to a workflow. Step types: EMAIL, DELAY, WAIT_FOR_EVENT, CONDITION, WEBHOOK, UPDATE_CONTACT.",
    schema: AddStep,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/steps`, body),
  },
  {
    name: "plunk_update_workflow_step",
    description: "Update a workflow step.",
    schema: UpdateStep,
    handler: ({ id, stepId, ...body }, plunk) => plunk.patch(`/workflows/${enc(id)}/steps/${enc(stepId)}`, body),
  },
  {
    name: "plunk_delete_workflow_step",
    description: "Delete a workflow step.",
    schema: StepRef,
    handler: ({ id, stepId }, plunk) => plunk.delete(`/workflows/${enc(id)}/steps/${enc(stepId)}`),
  },
  {
    name: "plunk_add_workflow_transition",
    description: "Connect two steps in a workflow.",
    schema: AddTransition,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/transitions`, body),
  },
  {
    name: "plunk_delete_workflow_transition",
    description: "Remove a transition between steps.",
    schema: TransitionRef,
    handler: ({ id, transitionId }, plunk) => plunk.delete(`/workflows/${enc(id)}/transitions/${enc(transitionId)}`),
  },
  {
    name: "plunk_start_workflow_execution",
    description: "Manually start a workflow execution for a specific contact.",
    schema: StartExecution,
    handler: ({ id, ...body }, plunk) => plunk.post(`/workflows/${enc(id)}/executions`, body),
  },
  {
    name: "plunk_list_workflow_executions",
    description: "List executions of a workflow.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/workflows/${enc(id)}/executions`),
  },
  {
    name: "plunk_get_workflow_execution",
    description: "Get details of a single workflow execution.",
    schema: ExecutionRef,
    handler: ({ id, executionId }, plunk) => plunk.get(`/workflows/${enc(id)}/executions/${enc(executionId)}`),
  },
  {
    name: "plunk_cancel_workflow_execution",
    description: "Cancel a single in-flight workflow execution.",
    schema: ExecutionRef,
    handler: ({ id, executionId }, plunk) => plunk.delete(`/workflows/${enc(id)}/executions/${enc(executionId)}`),
  },
  {
    name: "plunk_cancel_all_workflow_executions",
    description: "Cancel ALL in-flight executions of a workflow.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.post(`/workflows/${enc(id)}/executions/cancel-all`),
  },
];
