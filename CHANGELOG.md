# Changelog

All notable changes to `@ignytehq/plunk-mcp` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-07-03

Targets Plunk v0.12.0 changes; backwards-compatible with v0.11.x instances.

### Added
- `plunk_bulk_delete_campaigns` — delete up to 1000 draft campaigns atomically via `POST /campaigns/bulk-update` (Plunk v0.12+).
- `plunk_bulk_delete_workflows` — delete up to 1000 workflows atomically via `POST /workflows/bulk-update` (Plunk v0.12+).
- `plunk_bulk_delete_templates` — delete up to 1000 templates atomically via `POST /templates/bulk-update` (Plunk v0.12+).
- `plunk_list_contacts` gained `cursor`, `search`, `subscribed`, `sort` (`email` / `createdAt`), and `dir` (`asc` / `desc`) query params. The `subscribed` filter was removed in v0.11 and reintroduced in v0.12.

### Changed
- `plunk_create_contact` description notes that emails are normalized server-side (case + whitespace) on Plunk v0.12+ — no need to lowercase or trim client-side.
- `plunk_add_workflow_step` config description updated:
  - `WEBHOOK` step: url/headers/body support template variable interpolation (e.g. `{{contact.email}}`) on v0.12+.
  - `UPDATE_CONTACT` step: gained `subscriptionAction` (`none` | `subscribe` | `unsubscribe`) — a workflow can now change subscription state as part of an update step. At least one of `updates` or `subscriptionAction` is required.
  - `DELAY` step: documented the 365-day maximum.

## [1.1.0] - 2026-06-03

Targets Plunk v0.11.0 changes; backwards-compatible with v0.10.x instances.

### Added
- `plunk_duplicate_workflow` tool — mirrors the existing `duplicate_campaign` / `duplicate_template` pattern. Backed by `POST /workflows/:id/duplicate` (new in Plunk v0.11). The copy is created disabled with no execution state.
- `PLUNK_PUBLIC_KEY` env var (optional). Plunk's `/v1/track` endpoint is gated by the public API key (`pk_*`), not the secret key. Without this set, `plunk_track_event` now fails fast with a clear error instead of returning a generic 401 from Plunk.

### Changed
- `plunk_track_event` now routes through the public key. Behavior on the wire matches v0.11 `/v1/track` semantics: omitting `subscribed` preserves the contact's existing subscription state (in v0.10 it would silently default to `true` and resubscribe unsubscribed contacts). Tool description updated to reflect the new safe default.
- `plunk_update_contact` description expanded to surface v0.11's `email` change capability, the 409 collision response, and `data` merge semantics (null deletes keys, empty strings are ignored, reserved keys are filtered).
- `plunk_send_transactional` `from` field description updated to clarify it's optional and falls back to the project default sender (v0.11 no longer requires `from`).

### Fixed
- `plunk_track_event` was unusable against v0.10+ self-hosted Plunk instances when only `PLUNK_API_KEY` (sk_) was configured. It now uses the correct key class.

## [1.0.0] - 2026-05-XX

Initial release.
