# Changelog

All notable changes to `@ignytehq/plunk-mcp` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.0] - 2026-12-24

### Added
- Campaign preview. In clients that support MCP Apps, `plunk_get_campaign` also shows the rendered email with
  the campaign's name, subject, sender, status and recipient count, at desktop or mobile width. It works over
  stdio and HTTP and in read-only mode. The preview only displays: it cannot send, change or approve anything,
  and sending still asks for confirmation as before.
- The email in the preview is treated as untrusted. It is shown in a sandboxed frame with scripts off, its
  links go nowhere, and remote images are replaced by placeholders, because loading one can count as an open.
- `plunk_get_campaign` returns structured data beside its text to clients that declare MCP Apps support. For
  every other client its result is unchanged. Over HTTP a 2025-protocol client cannot be asked what it
  supports, so it sees the preview offered in the tool list and gets the same text result as before.

## [3.1.0] - 2026-12-23

Checked against Plunk v0.21.0. v0.20.0 is still the minimum.

### Added
- Confirmation before an automation starts emailing people: turning on a workflow that sends email,
  changing the trigger, re-entry or throttle of one that is on, adding an email step to one that is on,
  and starting one for a contact. If the workflow cannot be read, the prompt is shown anyway. As with
  the other gated calls, 2025-protocol clients over HTTP are refused.
- Server instructions: how campaigns, workflows, projects and confirmations fit together, for clients
  that pass them to the model.
- On the 2026-07-28 protocol, clients may cache the tool list for an hour instead of fetching over
  100 KB each time. The server also gives a display name, description and website, and no longer claims
  to announce tool-list changes, which never happen.

### Fixed
- An approval works once. On the 2026-07-28 protocol, resending an approved call within ten minutes ran
  it again, although the README said it could not.
- A call cancelled while its confirmation is being prepared or answered no longer goes ahead.
- The `plunk_send_campaign` prompt shows the campaign's name, subject and recipient count. It showed
  only the id and "its configured audience", because Plunk wraps that response in `data` and names the
  count `totalRecipients`.
- `plunk_update_workflow` no longer offers the `SCHEDULE` trigger. Plunk never ran such workflows, and
  v0.21 refuses them.
- `plunk_cancel_campaign` says that a campaign returns to draft only if no mail had gone out.

## [3.0.1] - 2026-12-22

### Added
- `npm run api-diff` (`scripts/plunk-api-diff.mjs`): compares Plunk's API between two releases from its
  source and flags changes to endpoints the tools call. `package.json` now records `plunkTested`.

### Changed
- Over HTTP, one tool call's arguments may hold at most 100,000 array elements and object keys together.
  A larger call gets an error saying so. For a very large contact import, pass `csv` instead of
  `contacts`. Stdio has no such limit.
- Over HTTP, a batch of more than 100 JSON-RPC messages is refused, and a 2026-07-28 request must carry
  the `MCP-Protocol-Version` header, as the protocol requires. Both come from the MCP SDK.
- The Docker image no longer contains npm, npx, corepack or yarn; the server only needs `node`.
  Running the package with `npx` outside Docker is unchanged.

### Security
- `@modelcontextprotocol/server` 2.0.0 → 2.6.0. This fixes unbounded request bodies and batches
  (GHSA-f897-62hf-6gxq) and memory exhaustion while validating a request (GHSA-46jr-4wx8-v453); the
  second needs the 100,000 limit above to take effect. The same update covers GHSA-jm63-cq47-j5jp and
  GHSA-rvq5-wwqv-78pq, which did not affect this server: it builds a new server for every request and
  checks each token's audience itself. The 16 MiB request limit for image uploads is unchanged.
- `zod` 4.6.5 → 4.6.7, for GHSA-mrhx-c7xc-m3w5.
- Removing the package managers from the Docker image also removes the vulnerable packages bundled with
  npm, which were most of what image scanners reported.
- The Docker image installs Alpine's busybox update, for CVE-2026-124747, which the Node base image does
  not include yet.

## [3.0.0] - 2026-12-13

Requires **Plunk v0.20.0 or newer**. Plunk rewrote its analytics API in v0.17, removing three of the
endpoints 2.x called, and v0.20 added scoped API keys and the domain-authentication endpoint. This
release is built against v0.20 and drops support for older Plunk. Stay on 2.x
(`@ignytehq/plunk-mcp@2`) for those.

### Added
- **Streamable HTTP**, with `--http` or `PLUNK_MCP_TRANSPORT=http`: stateless, both protocol eras,
  `/healthz`, optional bearer token, Host and Origin checks. Refuses to listen beyond loopback
  without authentication.
- **Sign-in through any OAuth / OpenID Connect provider** (Pocket-ID, Authentik, Keycloak…) for
  HTTP: checks the access token's signature, issuer, expiry and audience (RFC 8707), required
  scopes, and an allowlist of users and optionally clients. Publishes protected-resource metadata
  (RFC 9728) and answers with a `WWW-Authenticate` challenge, so Claude, ChatGPT and other
  assistants find the provider on their own.
- **Docker image**, `ghcr.io/ignytehq/plunk-mcp`, for HTTP mode: amd64 and arm64, unprivileged
  user, health check. Published by CI only for version tags.
- **Signed confirmations.** On the 2026-07-28 protocol the confirmation prompt carries an
  HMAC-signed `requestState` bound to the tool, project, arguments and caller, and the answer is only
  accepted with it. Stdio gets this too. Over HTTP, 2025-era clients cannot answer a prompt, so gated
  tools refuse them with an explanation.
- **Several projects from one server.** Set `PLUNK_API_KEY_1`, `PLUNK_API_KEY_2`, … (and optionally
  `PLUNK_PROJECT_NAME_<n>` and `PLUNK_PUBLIC_KEY_<n>`). Every tool then takes a required `project`
  argument, by number or name; an unknown one is refused with the valid choices, and confirmation
  prompts name the project. Unnamed projects are shown to the model with their verified sending
  domains. A single `PLUNK_API_KEY` works as before.
- **Scheduled email.** `plunk_send_transactional` takes `delivery.at` (up to 30 days ahead) and
  `delivery.throttle` (at most once per window, per recipient or per project). New:
  `plunk_get_email`, `plunk_get_email_body`, `plunk_reschedule_email`, `plunk_cancel_email`.
  `plunk_list_upcoming_sends` takes `limit` and `daysAhead` and lists scheduled transactional email.
- **New analytics**, on v0.20's endpoints: `plunk_get_analytics_overview`,
  `plunk_get_analytics_leaderboard` (campaigns, templates or workflows), `plunk_get_deliverability`,
  `plunk_get_link_clicks`, `plunk_get_engagement_heatmap`, `plunk_get_audience_growth`. All take
  `from`, `to`, `tz` and `stream`, and return the previous period beside the current one.
- `plunk_get_domain_authentication`: DKIM, MAIL FROM and DMARC status per sending domain.
- Workflow `throttle` on `plunk_create_workflow` and `plunk_update_workflow`.
- `plunk_list_templates` takes `search`, `type`, `page`, `pageSize`, `sort` and `dir`; it returned
  only the first 20 before.
- `plunk_list_campaign_recipients` lists unsubscribes as well as bounces and complaints.

### Fixed
- **Bulk subscribe, unsubscribe and delete of contacts** sent no `mode`, and Plunk has refused that
  since v0.15. They work now.
- **`plunk_import_contacts`** sent JSON to an endpoint that only takes a file. It now uploads a CSV,
  built from `contacts` or passed through from `csv`.
- **`plunk_upload_image`** sent JSON to an endpoint that only takes a file. It now uploads the image.
- **`plunk_get_activity`** sent `type` and `page`, which Plunk ignored, so filters and paging silently
  did nothing.
- **`plunk_list_domains`** and **`plunk_add_domain`** required a project UUID the key already
  implies. Both now use the key's own project.

### Changed
- Template and campaign lists leave out HTML bodies, which made them very large. `plunk_get_template`
  and `plunk_get_campaign` return them.
- Plunk version notes (`Plunk v0.12+` and so on) are gone from tool descriptions, since every
  supported Plunk has every feature.

### Breaking
- **Plunk v0.20.0 or newer required.**
- **Node.js 22 or newer** (was 20, which reached end of life in April 2026).
- `plunk_get_top_campaigns` and `plunk_get_campaign_breakdown` removed: their endpoints are gone.
  Use `plunk_get_analytics_leaderboard`.
- `plunk_get_analytics_timeseries` and `plunk_get_top_events` take `from`/`to`/`tz`/`stream`;
  `interval` removed.
- `plunk_list_contacts`: `subscribed` replaced by `status`; `page` and the `alphabetical`/`latest`
  sorts removed.
- `plunk_get_activity`: `type` and `page` replaced by `types` and `cursor`.
- `plunk_list_domains` takes no arguments; `plunk_add_domain`'s `projectId` is optional.
- `plunk_import_contacts` takes `contacts` or `csv`.
- `plunk_upload_image`'s `contentType` is limited to PNG, JPEG, GIF and WebP.
- Capability detection removed, with `PLUNK_SKIP_CAPABILITY_DETECTION`.
- Numbered keys take precedence: with any `PLUNK_API_KEY_<n>` set, `PLUNK_API_KEY` and
  `PLUNK_MCP_API_KEY` are ignored (with a warning) and `PLUNK_PUBLIC_KEY` is refused.

## [2.0.0] - 2026-09-28

Migrated to the v2 MCP SDK, plus a safety model and a long-standing default-URL bug.

### Added — Plunk v0.13 to v0.15 support
- `plunk_snooze_contact` — pause marketing email for a fixed period (2 weeks to 1 year), after which
  the contact resubscribes on their own. Plunk added this as a gentler alternative to unsubscribing,
  and `plunk_unsubscribe_contact` now points at it. Plunk v0.15+.
- `plunk_archive_campaign`, `plunk_unarchive_campaign`, `plunk_bulk_archive_campaigns` — hide finished
  campaigns from the default list without losing their history. Reversible, so not behind the
  confirmation gate. Plunk v0.15+.
- `plunk_list_campaign_recipients` — the actual addresses that bounced or marked a campaign as spam,
  rather than only the totals. Plunk v0.15+.
- `plunk_insert_workflow_step` — insert a step into an existing connection, so A→B becomes A→new→B
  with both sides rewired in one call. Safer than deleting a connection and rebuilding it, because
  the workflow is never left broken partway through, and Plunk validates the result. Plunk v0.13+.
- `plunk_list_campaigns` gained `search`, `archived`, `sort` and `dir`.
- **Idempotency keys** on `plunk_send_transactional` and `plunk_track_event`. Pass an optional
  `idempotencyKey` and a reused key is refused with 409 rather than sending twice, which makes a retry
  after a timeout safe. Never derived automatically — an automatic key would silently change send
  semantics, so it only applies when a caller asks for it. Plunk v0.13+.

### Fixed
- `plunk_track_event` no longer requires `PLUNK_PUBLIC_KEY`. Without one it upserts the contact and
  records the event against its id, instead of failing. The fallback forwards `subscribed` only when
  the caller set it, so tracking an event can never resubscribe someone who opted out.

### Breaking
- **Node >= 20 required** (was >= 18). `@modelcontextprotocol/server` v2 requires it.
- **`PLUNK_API_URL` now defaults to `https://next-api.useplunk.com`.** The previous default,
  `https://api.useplunk.com`, serves the *legacy* Plunk API: every unversioned route this server uses
  (`/contacts`, `/campaigns`, `/workflows`, `/segments`, `/templates`, `/activity`, `/analytics/*`)
  returns 404 there, and capability detection fell through to exposing all tools anyway, so every call
  failed. Anyone on hosted Plunk who did not set `PLUNK_API_URL` explicitly had a server that could not
  work. Broken since 1.0.0. Self-hosted users who set the variable are unaffected.

### Changed
- Migrated from `@modelcontextprotocol/sdk` v1 to `@modelcontextprotocol/server` v2, and from zod 3 to
  zod 4. Tools are now registered through `McpServer.registerTool` and served by `serveStdio`, which
  negotiates protocol era per connection — 2025-era clients are served exactly as before.
- Dropped `zod-to-json-schema`. Zod 4 exposes JSON Schema through Standard Schema, which the SDK reads
  directly, and it validates arguments before the handler runs.
- Capability detection now resolves once before the first connection is served, bounded at 8s, rather
  than racing the first `tools/list`. A timeout exposes all tools with a warning.

### Fixed
- **Segment and campaign filter trees are no longer advertised as `any`.** The recursive
  filter-condition schema used `z.lazy`, which `zod-to-json-schema` could not represent — it emitted
  `Recursive reference detected ... Defaulting to any` at startup and published an empty schema, so the
  model got no structure for the most complex input this server exposes. Rebuilt with zod 4 getter
  recursion, which emits proper `$ref`/`$defs`.

### Added
- **Human confirmation for sends and bulk deletes.** Eight tools — `plunk_send_campaign`,
  `plunk_send_transactional` (more than one recipient), the four `plunk_bulk_delete_*` tools,
  `plunk_bulk_unsubscribe_contacts` and `plunk_cancel_all_workflow_executions` — now require a
  confirmation that arrives through an elicitation round-trip rather than as a tool argument, so the
  model cannot grant it to itself. Campaign prompts are grounded in a fresh fetch of the campaign's
  name, subject and real audience size. Modern (2026-07-28) clients get the `input_required`
  round-trip; 2025-era clients get the push-style elicitation request; a client that can do neither is
  refused. `PLUNK_ALLOW_UNCONFIRMED_SENDS=true` bypasses the gate for headless automation. A declined
  prompt ends the call rather than being re-asked. The table lives in `src/confirmations.ts`.
- **Read-only mode.** `PLUNK_READ_ONLY=true` or `--read-only` registers only the 40 read-only tools;
  the 54 mutating ones are never registered, so they are absent from `tools/list` and cannot be invoked
  by name. Enforced at registration rather than at call time.
- **Tool annotations on all 94 tools** — `readOnlyHint`, `destructiveHint`, `idempotentHint`,
  `openWorldHint`. The classification lives in one table, `src/annotations.ts`, and `annotationsFor()`
  defaults to destructive, so a tool missing from the table is hidden in read-only mode rather than
  silently exposed.
- `PLUNK_MCP_API_KEY` / `PLUNK_MCP_API_URL`, which take precedence over the unprefixed names. A
  self-hosted Plunk API server uses `PLUNK_API_KEY` for its own platform-notification key, belonging to
  a different project; without the override, a server running on that host silently reads and writes
  the wrong project.
- `--read-only` and `--api-url=<url>` flags, which win over the environment.
- Startup validation: a `pk_*` key in the secret slot, a non-`pk_*` public key, or a non-absolute API
  URL now exit with an explanation instead of letting every tool call 401.

### Changed
- **Rewrote all 94 tool descriptions** into a consistent structure — Purpose / Not for / Returns /
  Use when / Note — and gave every tool a short `title`. The `Not for` section is the point: with 94
  tools the failure mode is a model picking the wrong one of four that sound alike, so every tool now
  names the sibling a caller probably wanted instead. Destructive tools point at their safer
  counterpart (`plunk_delete_contact` → `plunk_unsubscribe_contact`, `plunk_send_campaign` →
  `plunk_test_campaign`). Built with a `describe()` helper so the shape cannot drift, and the
  cross-references are verified by tests — a description can never name a tool that does not exist.

### Internal
- Added a test suite (vitest, `npm test`): 68 tests over annotation invariants, schema regressions,
  description structure and cross-reference integrity, confirmation builders, and protocol-level
  integration against the real binary over stdio. No test
  contacts a live Plunk instance. Each area was chosen to cover a regression that occurred during
  development, and the suite was mutation-checked — deliberately reintroducing each bug fails it.

### Notes
- Sends are annotated `destructiveHint: true` (`plunk_send_campaign`, `plunk_send_transactional`,
  `plunk_start_workflow_execution`). Irreversible rather than destructive, but clients that gate on the
  hint should gate on these.
- The confirmation gate is deliberately narrower than `destructiveHint`: it covers what is
  irreversible *and* wide. Single deletes are annotated but not gated — gating everything would train
  people to set `PLUNK_ALLOW_UNCONFIRMED_SENDS` and lose the gate altogether.
- README tool count corrected: 94 tools (was documented as 84).
- `plunk_add_domain` and `plunk_delete_domain` are kept, unlike in Plunk's own MCP server, which
  withholds them because those endpoints skip the admin-role check under API-key auth. Both are
  excluded from read-only mode, and `plunk_delete_domain` is now behind the confirmation gate.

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
