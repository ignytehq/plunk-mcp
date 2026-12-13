import type { ToolAnnotations } from "./types.js";

/**
 * Safety classification for every tool, in one auditable place.
 *
 * Kept here rather than beside each tool definition on purpose: this table is
 * the security posture of the whole server, and it is worth being able to read
 * all 88 rows at once. `annotationsFor` fails closed — a tool missing from this
 * table is treated as a destructive write, so it is hidden in read-only mode
 * rather than silently exposed.
 */

/** No side effects. The only class registered when PLUNK_READ_ONLY is set. */
const READ: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** Creates something new. Calling twice creates two. */
const CREATE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
};

/** Changes existing state to a value we supply. Calling twice lands the same. */
const UPDATE: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

/** Deletes, cancels, or removes. Repeating is harmless; the first one is not. */
const DESTROY: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
  openWorldHint: true,
};

/**
 * Puts mail in front of a human. Not "destructive" in the delete sense, but
 * irreversible in the only sense that matters for an email tool, so it carries
 * the same hint — a client that gates on destructiveHint should gate on this.
 */
const SEND: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: true,
};

export const TOOL_ANNOTATIONS: Record<string, ToolAnnotations> = {
  // ── activity ────────────────────────────────────────────────────────────
  plunk_get_activity: READ,
  plunk_get_activity_stats: READ,
  plunk_get_recent_activity_count: READ,
  plunk_list_activity_types: READ,
  plunk_list_upcoming_sends: READ,

  // ── analytics ───────────────────────────────────────────────────────────
  plunk_get_analytics_overview: READ,
  plunk_get_analytics_timeseries: READ,
  plunk_get_analytics_leaderboard: READ,
  plunk_get_deliverability: READ,
  plunk_get_link_clicks: READ,
  plunk_get_engagement_heatmap: READ,
  plunk_get_audience_growth: READ,
  plunk_get_top_events: READ,

  // ── campaigns ───────────────────────────────────────────────────────────
  plunk_list_campaigns: READ,
  plunk_get_campaign: READ,
  plunk_get_campaign_stats: READ,
  plunk_create_campaign: CREATE,
  plunk_update_campaign: UPDATE,
  plunk_duplicate_campaign: CREATE,
  plunk_delete_campaign: DESTROY,
  plunk_bulk_delete_campaigns: DESTROY,
  plunk_cancel_campaign: DESTROY,
  // Reversible via plunk_unarchive_campaign; nothing is lost.
  plunk_archive_campaign: UPDATE,
  plunk_unarchive_campaign: UPDATE,
  plunk_bulk_archive_campaigns: UPDATE,
  plunk_list_campaign_recipients: READ,
  plunk_send_campaign: SEND,
  // Goes to one project member, not the audience — a write, but not a blast.
  plunk_test_campaign: CREATE,

  // ── contacts ────────────────────────────────────────────────────────────
  plunk_list_contacts: READ,
  plunk_get_contact: READ,
  // POST, but it is a search: no state changes.
  plunk_lookup_contacts: READ,
  plunk_get_import_status: READ,
  plunk_get_bulk_job_status: READ,
  plunk_list_contact_fields: READ,
  plunk_get_field_values: READ,
  plunk_get_field_usage: READ,
  // Upsert: same email twice converges rather than duplicating.
  plunk_create_contact: UPDATE,
  plunk_update_contact: UPDATE,
  plunk_subscribe_contact: UPDATE,
  // Reversible via plunk_subscribe_contact, so not DESTROY.
  plunk_unsubscribe_contact: UPDATE,
  // A timed pause that reverses itself; gentler than an unsubscribe.
  plunk_snooze_contact: UPDATE,
  plunk_bulk_subscribe_contacts: UPDATE,
  plunk_bulk_unsubscribe_contacts: UPDATE,
  plunk_import_contacts: CREATE,
  plunk_delete_contact: DESTROY,
  plunk_bulk_delete_contacts: DESTROY,
  plunk_delete_contact_field: DESTROY,

  // ── domains ─────────────────────────────────────────────────────────────
  plunk_list_domains: READ,
  plunk_get_domain_authentication: READ,
  // GET that re-checks DNS. Changes verification state, nothing of the user's.
  plunk_verify_domain: READ,
  plunk_add_domain: CREATE,
  plunk_delete_domain: DESTROY,

  // ── events ──────────────────────────────────────────────────────────────
  plunk_list_events: READ,
  plunk_get_event_stats: READ,
  plunk_list_event_names: READ,
  plunk_get_contact_events: READ,
  plunk_get_event_usage: READ,
  plunk_delete_event: DESTROY,

  // ── segments ────────────────────────────────────────────────────────────
  plunk_list_segments: READ,
  plunk_get_segment: READ,
  plunk_list_segment_contacts: READ,
  plunk_create_segment: CREATE,
  plunk_update_segment: UPDATE,
  plunk_add_segment_members: UPDATE,
  plunk_compute_segment: UPDATE,
  plunk_refresh_segment_count: UPDATE,
  plunk_remove_segment_members: DESTROY,
  plunk_delete_segment: DESTROY,

  // ── templates ───────────────────────────────────────────────────────────
  plunk_list_templates: READ,
  plunk_get_template: READ,
  plunk_get_template_usage: READ,
  plunk_create_template: CREATE,
  plunk_update_template: UPDATE,
  plunk_duplicate_template: CREATE,
  plunk_delete_template: DESTROY,
  plunk_bulk_delete_templates: DESTROY,

  // ── transactional ───────────────────────────────────────────────────────
  plunk_verify_email: READ,
  plunk_send_transactional: SEND,
  plunk_get_email: READ,
  plunk_get_email_body: READ,
  plunk_reschedule_email: UPDATE,
  plunk_cancel_email: DESTROY,
  plunk_track_event: CREATE,

  // ── uploads ─────────────────────────────────────────────────────────────
  plunk_upload_image: CREATE,

  // ── workflows ───────────────────────────────────────────────────────────
  plunk_list_workflows: READ,
  plunk_list_workflow_fields: READ,
  plunk_get_workflow: READ,
  plunk_list_workflow_executions: READ,
  plunk_get_workflow_execution: READ,
  plunk_create_workflow: CREATE,
  plunk_update_workflow: UPDATE,
  plunk_duplicate_workflow: CREATE,
  plunk_add_workflow_step: CREATE,
  plunk_update_workflow_step: UPDATE,
  plunk_add_workflow_transition: CREATE,
  plunk_insert_workflow_step: CREATE,
  // Runs the workflow against a contact, which can put mail in flight.
  plunk_start_workflow_execution: SEND,
  plunk_delete_workflow: DESTROY,
  plunk_bulk_delete_workflows: DESTROY,
  plunk_delete_workflow_step: DESTROY,
  plunk_delete_workflow_transition: DESTROY,
  plunk_cancel_workflow_execution: DESTROY,
  plunk_cancel_all_workflow_executions: DESTROY,
};

/**
 * Annotations for a tool, defaulting to the most restrictive classification.
 * An unclassified tool is never treated as safe.
 */
export function annotationsFor(name: string): ToolAnnotations {
  return TOOL_ANNOTATIONS[name] ?? DESTROY;
}
