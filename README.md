# plunk-mcp

A Model Context Protocol server for [Plunk](https://useplunk.com), the open-source self-hosted email platform. Gives any MCP client (Claude, Cursor, a self-hosted model and others) 103 tools across the Plunk API: transactional and scheduled email, contacts, campaigns, segments, templates, workflows, events, analytics. One server can serve several Plunk projects.

Unofficial. Not affiliated with Plunk. Built by [Ignyte](https://github.com/ignytehq).

## Why this exists

Plunk's official Node SDK does two things: `track` and `send`. The API behind those two methods has grown into a full email automation platform that includes workflows, segments, templates, analytics, but the SDK never caught up. So an assistant couldn't reach any of it.

This MCP closes that gap. Every endpoint an assistant can usefully call, it can call.

## Requirements

**Plunk v0.20.0 or newer**: the active codebase, [`useplunk/plunk`](https://github.com/useplunk/plunk), distributed as `ghcr.io/useplunk/plunk`. Self-hosted or on [useplunk.com](https://useplunk.com). For older Plunk releases use plunk-mcp 2.x (`npx -y @ignytehq/plunk-mcp@2`); Plunk rewrote its analytics API in v0.17, and v0.20 added scoped API keys and the domain-authentication endpoint; 3.0 is built against v0.20.

Note that this MCP does not support the legacy `driaug/plunk` Docker image. If you're on that image, see [Migrating from legacy](#migrating-from-legacy-driaugplunk).

Node.js ≥ 22 for `npx`, or the Docker image (see [Docker](#docker)).

## Install

Any MCP client that launches local servers takes the same block. In Claude Code that is `~/.claude.json`; in Claude Desktop, Cursor and most others it is their `mcpServers` settings:

```json
{
  "mcpServers": {
    "plunk": {
      "command": "npx",
      "args": ["-y", "@ignytehq/plunk-mcp"],
      "env": {
        "PLUNK_API_KEY": "sk_your_secret_key_here",
        "PLUNK_API_URL": "https://your-plunk-host"
      }
    }
  }
}
```

Restart the client.

`PLUNK_API_URL` is optional on hosted Plunk. It defaults to `https://next-api.useplunk.com`, which is
the API for the active `useplunk/plunk` codebase — *not* `api.useplunk.com`, which serves the legacy
API and 404s every route this server uses.

`PLUNK_PUBLIC_KEY` is optional. Plunk's `/v1/track` endpoint only accepts the public key (`pk_*`); without one, `plunk_track_event` upserts the contact and records the event in two calls with the secret key instead, which comes to the same thing.

### Multiple Plunk projects

A Plunk API key belongs to one project. To reach several, number the keys:

```json
{
  "mcpServers": {
    "plunk": {
      "command": "npx",
      "args": ["-y", "@ignytehq/plunk-mcp"],
      "env": {
        "PLUNK_API_URL": "https://plunk.example.com",
        "PLUNK_API_KEY_1": "sk_...",
        "PLUNK_API_KEY_2": "sk_...",
        "PLUNK_PROJECT_NAME_2": "Newsletter"
      }
    }
  }
}
```

With more than one key, every tool takes a required `project` argument. It accepts the number (`2`) or
the name's label (`"newsletter"`), and an unknown value is refused with the list of valid ones, so the
model corrects itself in one step. There is no "current project" for it to lose track of: each call
says which project it acts on, and confirmation prompts start with that project's label.

Names are optional. A project without one is labelled `project_<n>`, and the server shows the model
its verified sending domains beside the number (`2 (mail.example.com)`), read once at startup, so it
can tell the projects apart anyway. Numbers may skip (`_1`, `_3`), and each project can have its own
`PLUNK_PUBLIC_KEY_<n>`.

One server per project, each with a plain `PLUNK_API_KEY`, still works if you prefer separate tool
namespaces.

### Over HTTP

Clients that connect to a URL rather than launching a process need the server running on its own:

```bash
PLUNK_API_KEY_1=sk_... PLUNK_API_KEY_2=sk_... \
PLUNK_MCP_BEARER_TOKEN=$(openssl rand -hex 32) \
npx -y @ignytehq/plunk-mcp --http
```

That serves Streamable HTTP at `http://127.0.0.1:3000/mcp`, plus `/healthz` for health checks. It
is stateless: every request gets a fresh server instance, so it restarts freely and can sit behind any
reverse proxy. Clients on the 2026-07-28 protocol and on the 2025 protocol are both served.

**Authentication.** Anyone who reaches the port can act on every configured project, so the server
refuses to listen beyond loopback (`PLUNK_MCP_HOST=0.0.0.0`) without one of:

- **Sign-in through your identity provider** (below). This is what Claude, ChatGPT and other
  assistants that connect by URL use.
- `PLUNK_MCP_BEARER_TOKEN`: clients send `Authorization: Bearer <token>`. Fine for self-hosted
  model front-ends and scripts that let you set a header.
- `PLUNK_MCP_AUTH_HANDLED_UPSTREAM=true`: you are stating that a proxy in front authenticates every
  request. The server then checks nothing itself.

Set `PLUNK_MCP_ALLOWED_HOSTS` to the public name the server answers to (e.g. `mcp.example.com`), so
requests with any other Host header, and browser pages from other origins, are refused.

### Sign-in through your identity provider

Any OAuth 2.1 / OpenID Connect provider works: Pocket-ID, Authentik, Keycloak, Zitadel, Auth0. The
assistant sends you to the provider to sign in, gets an access token issued for this server, and sends
it with every request. This server only checks the token: signed by the provider, not expired, issued
for this server's URL, and for a person you allowed.

```bash
PLUNK_MCP_TRANSPORT=http
PLUNK_MCP_HOST=0.0.0.0
PLUNK_MCP_OAUTH_ISSUER=https://id.example.com
PLUNK_MCP_RESOURCE_URL=https://mcp.example.com/mcp
PLUNK_MCP_OAUTH_SUBJECTS=<your user id at the provider>
PLUNK_MCP_ALLOWED_HOSTS=mcp.example.com
```

The server publishes where to sign in at `/.well-known/oauth-protected-resource/mcp` (RFC 9728) and
answers unsigned requests with a `401` pointing there, which is how assistants find the provider on
their own. On the provider's side:

- **The token's audience must be `PLUNK_MCP_RESOURCE_URL`.** Clients ask for it with the `resource`
  parameter (RFC 8707). In Pocket-ID, create an API under *Administration → APIs* with that URL as its
  identifier. In Keycloak, add an audience mapper. A token issued for any other app is refused.
- **The client has to be known to the provider.** Claude and ChatGPT identify themselves with a
  client ID metadata document (an https URL as the client ID). Pocket-ID supports these under
  *Configuration → Features → Client ID metadata documents*; allow Claude's and ChatGPT's document
  URLs there. Providers with dynamic client registration accept them that way instead.
- **Choose who may use it.** `PLUNK_MCP_OAUTH_SUBJECTS` lists the user ids (`sub`) allowed in. The
  server will not start without it, unless `PLUNK_MCP_OAUTH_ANY_USER=true` says every user the
  provider signs in may act on these Plunk projects.

Optional: `PLUNK_MCP_OAUTH_SCOPES` requires scopes on the token (and is advertised to clients), and
`PLUNK_MCP_OAUTH_CLIENTS` limits which client IDs are accepted.

### Docker

`ghcr.io/ignytehq/plunk-mcp` runs HTTP mode on port 3000, as an unprivileged user, with a health
check on `/healthz`. It listens on all interfaces, so it will not start until sign-in, a bearer token
or `PLUNK_MCP_AUTH_HANDLED_UPSTREAM=true` is set.

```yaml
services:
  plunk-mcp:
    image: ghcr.io/ignytehq/plunk-mcp:3
    restart: unless-stopped
    environment:
      PLUNK_API_URL: https://plunk-api.example.com
      PLUNK_API_KEY_1: ${PLUNK_API_KEY_1}
      PLUNK_API_KEY_2: ${PLUNK_API_KEY_2}
      PLUNK_MCP_OAUTH_ISSUER: https://id.example.com
      PLUNK_MCP_RESOURCE_URL: https://mcp.example.com/mcp
      PLUNK_MCP_OAUTH_SUBJECTS: ${PLUNK_MCP_OAUTH_SUBJECTS}
      PLUNK_MCP_ALLOWED_HOSTS: mcp.example.com
      PLUNK_MCP_STATE_SECRET: ${PLUNK_MCP_STATE_SECRET}
```

Put it behind your reverse proxy with TLS; clients need https. Tags follow releases: `3`, `3.1`,
`3.1.0`. Images are built for amd64 and arm64.

**Confirmations over HTTP.** Clients on the 2026-07-28 protocol get the same confirmation prompt as
over stdio. The question carries a signed token tied to the exact tool, project and arguments, so a
"yes" cannot be forged, used twice, or reused for a different call. If you run more than one copy of
the server behind a load balancer, give them the same `PLUNK_MCP_STATE_SECRET`, so a question asked by
one copy can be answered at another; each copy remembers only the approvals it has used itself. Clients on the 2025 protocol cannot answer a server's question
over stateless HTTP, so the gated calls refuse them with an explanation. Either use stdio for
those clients, or set `PLUNK_ALLOW_UNCONFIRMED_SENDS=true` and rely on the client's own approval of
each tool call.

## Configuration

| Env var | Required | Default | What it does |
|---|---|---|---|
| `PLUNK_API_KEY` | one of these two | — | Secret API key (`sk_*`) for a single project. |
| `PLUNK_API_KEY_<n>` | one of these two | — | Secret key for project *n* (1, 2, 3…). Any numbered key switches the server to several projects, and `PLUNK_API_KEY` is then ignored with a warning. |
| `PLUNK_PROJECT_NAME_<n>` | no | `project_<n>` | A name for project *n*. The model uses it as the `project` argument, lowercased with underscores. |
| `PLUNK_PUBLIC_KEY` / `PLUNK_PUBLIC_KEY_<n>` | no | — | Public key (`pk_*`). Lets `plunk_track_event` use `/v1/track` in one call; without it the event is recorded in two calls with the secret key. |
| `PLUNK_API_URL` | no | `https://next-api.useplunk.com` | Base URL of your Plunk API, shared by every project. For self-hosted, point at the API host (e.g. `https://api.plunk.example.com`, or `https://plunk.example.com/api` if your reverse proxy maps it that way). |
| `PLUNK_READ_ONLY` | no | `false` | `true` registers only the 47 read-only tools. Nothing can be created, changed, sent or deleted. |
| `PLUNK_ALLOW_UNCONFIRMED_SENDS` | no | `false` | `true` skips the confirmation prompt before sends and bulk deletes. For headless automation only. |
| `PLUNK_MCP_API_KEY` | no | — | Takes precedence over `PLUNK_API_KEY`. Use it when `PLUNK_API_KEY` is already taken in the environment — see below. |
| `PLUNK_MCP_API_URL` | no | — | Takes precedence over `PLUNK_API_URL`, for the same reason. |
| `PLUNK_MCP_TRANSPORT` | no | `stdio` | `http` serves Streamable HTTP instead of stdio. Same as `--http`. |
| `PLUNK_MCP_HOST` | no | `127.0.0.1` | Address to listen on in HTTP mode. Anything but loopback needs authentication. |
| `PLUNK_MCP_PORT` | no | `3000` | Port in HTTP mode. |
| `PLUNK_MCP_PATH` | no | `/mcp` | Where the MCP endpoint is mounted. |
| `PLUNK_MCP_BEARER_TOKEN` | no | — | A token of at least 32 characters that HTTP clients must send as `Authorization: Bearer`. |
| `PLUNK_MCP_AUTH_HANDLED_UPSTREAM` | no | `false` | `true` states that a proxy in front authenticates every request, allowing a wide bind with no token. |
| `PLUNK_MCP_ALLOWED_HOSTS` | no | local names on loopback | Comma-separated hostnames accepted in the Host header and in browser Origins. |
| `PLUNK_MCP_OAUTH_ISSUER` | no | — | Your identity provider's issuer URL. Turns on sign-in. |
| `PLUNK_MCP_RESOURCE_URL` | with sign-in | — | This server's public URL, e.g. `https://mcp.example.com/mcp`. Tokens must be issued for it. |
| `PLUNK_MCP_OAUTH_SUBJECTS` | with sign-in | — | Comma-separated user ids (`sub`) allowed in. |
| `PLUNK_MCP_OAUTH_ANY_USER` | no | `false` | `true` lets in every user the provider signs in, instead of a list. |
| `PLUNK_MCP_OAUTH_SCOPES` | no | — | Scopes a token must carry, space- or comma-separated. |
| `PLUNK_MCP_OAUTH_CLIENTS` | no | any | Client IDs accepted, comma-separated. |
| `PLUNK_MCP_OAUTH_AUDIENCE` | no | the resource URL | What the token's `aud` must contain, for providers that cannot use the URL. |
| `PLUNK_MCP_STATE_SECRET` | no | random per process | Key (32+ bytes) that signs confirmation prompts. Share it between copies behind a load balancer. |

The flags `--read-only`, `--http` and `--api-url=<url>` do the same as their environment variables, and win over them.

### If you self-host Plunk on the same machine

Plunk's own API server uses an environment variable called `PLUNK_API_KEY` for its platform
notification emails — and that key belongs to a *different* project. If both are present in the same
environment, this server would silently talk to the wrong project rather than error. Set
`PLUNK_MCP_API_KEY` and it wins.

## Tests

`npm test` builds and runs the suite (vitest). It never touches a real Plunk instance — the
integration tests point the server at an unroutable address, so a tool that gets past a gate fails at
the socket, which is what proves it got past. The campaign preview's tests use a local stand-in for Plunk instead.

Nine areas. Most cover a regression that actually happened during development:

- **Annotation invariants** — every tool classified, no orphan rows, the fail-closed default holds,
  and no tool whose verb implies a side effect is admitted to read-only mode.
- **Schema regressions** — identifiers accept well-formed non-RFC UUIDs (zod 4's `z.uuid()` rejects
  them where zod 3 did not), and the recursive filter tree is advertised with real structure at both
  its outer *and* nested level.
- **Confirmation builders** — thresholds, counts, pluralisation, address-preview capping, and prompts
  grounded in a fetched campaign, including when that fetch fails.
- **Request shapes** — what each tool sends to Plunk, checked against v0.20's own routes and schemas:
  analytics paths, `mode: "ids"` on bulk contact operations, multipart import and upload, cursor
  paging, domain calls without a project id, scheduled email.
- **Configuration** — numbered keys, gaps, names, warnings for ignored or orphaned variables, and the
  HTTP settings.
- **Sign-in** — the real binary against a stand-in identity provider: good tokens, and tokens for
  another app, from another signer or issuer, expired, for the wrong person, short of a scope, or from
  a client not on the list.
- **HTTP** — the real binary over Streamable HTTP: both protocol eras, the signed confirmation
  round-trip across two separate requests, bearer tokens, Host and Origin checks, and refusing a
  wide bind without authentication.
- **Campaign preview** — the view and structured data for clients that show views, an unchanged result for
  those that do not, over stdio and HTTP, and the page itself: a hostile email is stripped and sandboxed, and
  the page asks its host for nothing but its size and display mode.
- **Protocol integration** — the real binary over stdio: registration counts, read-only withholding,
  the confirmation round-trip on both protocol eras, declines, malformed confirmations, the bypass
  variable, startup validation, and the `project` argument with several keys.

## Safety

A Plunk secret key is all-or-nothing over its project, so this server adds its own brakes.

**Read-only mode is enforced by registration.** With `PLUNK_READ_ONLY=true` (or `--read-only`) the 56
mutating tools are never registered, so they do not appear in `tools/list` and cannot be invoked even
by name. The gate reads each tool's `readOnlyHint` annotation, and an unclassified tool defaults to
destructive — a tool is excluded unless it is known to be safe, never the other way round.

**Every tool is annotated.** All 103 carry `readOnlyHint`, `destructiveHint`, `idempotentHint` and
`openWorldHint`, so clients that gate on annotations can prompt before a send or a delete without
pattern-matching on tool names. Clients that let you allow, ask or deny each tool (Claude Code and
others) can use these to set sensible defaults; that per-tool choice is yours to make in the client. Sends (`plunk_send_campaign`, `plunk_send_transactional`,
`plunk_start_workflow_execution`) are marked destructive: not destructive in the delete sense, but
irreversible in the only sense that matters for email.

**Sends and bulk deletes ask a human first.** Thirteen tools are gated behind a confirmation the model
cannot grant itself — it arrives through an elicitation round-trip, on a channel the model never
writes to, so a `true` originated with the person at the keyboard:

| Tool | When it asks |
|---|---|
| `plunk_send_campaign` | always |
| `plunk_send_transactional` | more than one recipient |
| `plunk_update_workflow` | turning on a workflow that sends email, or, while it is on, changing its trigger, allowing re-entry or changing its throttle |
| `plunk_add_workflow_step` / `plunk_insert_workflow_step` | adding an email step to a workflow that is on |
| `plunk_start_workflow_execution` | the workflow sends email |
| `plunk_bulk_delete_campaigns` / `_workflows` / `_templates` / `_contacts` | always |
| `plunk_bulk_unsubscribe_contacts` | always |
| `plunk_cancel_all_workflow_executions` | always |
| `plunk_delete_domain` | always |

The prompt is built from what the API reports, not from what the model claims — asking to send a
campaign fetches its name, subject and real audience size first, so the blast radius in the prompt is
the true one. Both protocol eras are served: modern (2026-07-28) clients get the `input_required`
round-trip, 2025-era clients the push-style elicitation request. A client that can do neither cannot
send, which is the safe direction for mass email; `PLUNK_ALLOW_UNCONFIRMED_SENDS=true` is the
documented way out for headless automation.

A declined or cancelled prompt stops the call. It is not re-asked, so a refusal cannot be worn down by
repetition. On the 2026-07-28 protocol the answer has to come back with a token the server signed
when it asked, naming the tool, the project and a hash of the arguments, so an answer cannot be made
up without the prompt being shown, or carried over to a different call.

**A note on domain tools.** `plunk_add_domain` and `plunk_delete_domain` are exposed, unlike in
Plunk's own MCP server, which withholds them. Plunk's reasoning is worth knowing: those endpoints skip
the admin-role check when called with an API key, so an agent holding one can do something a non-admin
member of the same project cannot. They are excluded from read-only mode, and `plunk_delete_domain` is
gated behind confirmation, but if that authority is not something you want an agent to hold, run with
`PLUNK_READ_ONLY=true` or use a project whose key you are comfortable handing over.

The gate is deliberately narrower than `destructiveHint`: it covers what is irreversible *and* wide.
Single deletes are annotated but not gated — gating everything would train people to set the bypass
variable and lose the gate altogether. The table lives in
[`src/confirmations.ts`](src/confirmations.ts).

**Misconfiguration fails at startup, not at call time.** A `pk_*` key in the secret slot, a `sk_*` key
in the public slot, or a non-absolute API URL each exit with an explanation instead of letting every
tool 401 one call at a time.

The full classification lives in [`src/annotations.ts`](src/annotations.ts) — one table, 103 rows, so
the security posture of the server can be read in one screen.

A Plunk key may be limited to some resources (for example `contacts: read`) and some sending domains.
When a tool needs more, Plunk refuses with a message naming the permission, and the model sees that
message. A key with full access still grants full read and write access to its project, so use a
separate Plunk project, or a limited key, for anything you would not want an agent to change.

## What's in the box

103 tools across 11 categories — 47 read-only, 56 mutating.

| Category | Tools | Highlights |
|---|---|---|
| Transactional | 7 | `send_transactional` (now or scheduled, optionally throttled), get, reschedule and cancel a scheduled email, `track_event`, `verify_email` |
| Contacts | 19 | CRUD, CSV import, bulk subscribe/unsubscribe/delete, snooze, custom field management |
| Campaigns | 15 | Full lifecycle: create, update, send, cancel, test, archive, stats, bounce and unsubscribe lists |
| Segments | 10 | Dynamic + static segments, member management, recompute |
| Templates | 8 | Reusable email templates referenced from sends/campaigns/workflows |
| Workflows | 19 | Steps, transitions, executions, entry throttling — the whole automation builder |
| Events | 6 | Read API: history, stats, names, usage, delete |
| Domains | 5 | Add, verify, delete sending domains; DKIM/DMARC status |
| Activity | 5 | Activity feed, stats, upcoming sends |
| Analytics | 8 | Overview, timeseries, leaderboard, deliverability, link clicks, engagement heatmap, audience growth, top events |
| Uploads | 1 | Image uploads for templates and campaigns |

### Campaign preview

In clients that support [MCP Apps](https://github.com/modelcontextprotocol/ext-apps), `plunk_get_campaign`
shows the campaign as an email, with its name, subject, sender, status and recipient count. Ask to see a
campaign and it appears in the conversation.

![A scheduled campaign shown as a rendered email, with its subject, sender and recipient count above it](docs/campaign-preview.png)

- **It only displays.** It has no way to send, change or approve a campaign. Sending still goes through the
  [confirmation prompt](#safety).
- **The email is treated as untrusted.** It is shown in a sandboxed frame with scripts off, and its links go
  nowhere; hover over one to see its address.
- **Remote images do not load**, because loading one can count as an open and tells the image's host who is
  looking. Placeholders of the same size stand in for them. `plunk_test_campaign` sends you the real thing.
- **It shows the campaign as written.** `{{placeholders}}` are not filled in, and the unsubscribe footer Plunk
  adds when sending is not there yet.

Clients without MCP Apps get the same text result as always. The view is in
[`src/apps/`](src/apps/campaign-preview.ts).

Tool names follow `plunk_<verb>_<resource>`. Examples:

- `plunk_send_transactional` — send a one-off email
- `plunk_track_event` — fire an event (which then drives workflows and segment filters)
- `plunk_create_workflow` + `plunk_add_workflow_step` + `plunk_start_workflow_execution`
- `plunk_create_segment` (full filter-condition schema)
- `plunk_get_analytics_overview`, `plunk_get_analytics_leaderboard`, `plunk_get_deliverability`

Every tool has a typed input schema, a short title, and a structured description:

```
**Purpose:**  what it does
**Not for:**  the sibling you probably wanted instead, and why
**Returns:**  the shape of a success
**Use when:** the situation that should make you reach for it
**Note:**     limits, gotchas
```

With 103 tools the failure mode is not a model that cannot use a tool — it is a model that picks the
wrong one of four that sound alike. `Not for` is the load-bearing field, and every tool has one:
`plunk_delete_contact` points at `plunk_unsubscribe_contact`, `plunk_delete_campaign` at
`plunk_cancel_campaign`, `plunk_send_campaign` at `plunk_test_campaign`. Those cross-references are
checked by the test suite, so a pointer can never name a tool that does not exist.

The descriptions cost roughly 44 KB of context when all 103 tools are registered. `PLUNK_READ_ONLY`
cuts that to the 47 read tools if an agent only needs to look. Lists of templates and campaigns leave
out the HTML bodies, which `plunk_get_template` and `plunk_get_campaign` return, so browsing them does
not fill the context with markup.

## Upgrading from 2.x

3.0 requires Plunk v0.20.0 or newer and breaks these:

- **Analytics tools changed.** `plunk_get_top_campaigns` and `plunk_get_campaign_breakdown` are gone,
  because Plunk removed their endpoints; `plunk_get_analytics_leaderboard` replaces both.
  `plunk_get_analytics_timeseries` and `plunk_get_top_events` take `from`, `to`, `tz` and `stream`;
  the old `interval` was ignored by Plunk and is gone.
- **`plunk_list_contacts`** filters with `status` (subscribed, snoozed, unsubscribed) instead of
  `subscribed`, and pages by `cursor` only. `page` and the `alphabetical`/`latest` sorts are gone;
  Plunk had stopped reading them.
- **`plunk_get_activity`** takes `types` (a list), `contactId`, `startDate`, `endDate` and `cursor`.
  The old `type` and `page` were ignored by Plunk.
- **`plunk_list_domains`** takes no `projectId`, and `plunk_add_domain` only needs it for a project
  with no records yet. Both use the key's own project.
- **`plunk_import_contacts`** takes `contacts` or `csv` and uploads a CSV file. It never worked
  before: Plunk only accepts a file.
- **`plunk_upload_image`** takes `image/png`, `image/jpeg`, `image/gif` or `image/webp`, and now
  actually uploads.
- **Template and campaign lists** no longer include bodies.
- **Capability detection is gone**, and with it `PLUNK_SKIP_CAPABILITY_DETECTION`. Every tool is
  registered, because v0.20 has every endpoint.

Bulk subscribe, unsubscribe and delete of contacts were also refused by every Plunk release since
v0.15 and now work.

## Migrating from legacy `driaug/plunk`

The legacy image exposes a smaller, different API. This MCP won't fully work against it. The migration path:

1. Stand up `ghcr.io/useplunk/plunk:latest` on a separate host or subdomain. Don't disrupt your existing sender. The official guide is at [docs.useplunk.com/self-hosting/introduction](https://docs.useplunk.com/self-hosting/introduction).
2. Re-create your project on the new instance. Grab a fresh `sk_*` API key. The schemas differ; there's no in-place upgrade.
3. Export contacts from legacy (CSV from the dashboard). Import on the new instance via `plunk_import_contacts`, which takes the CSV as it is.
4. Re-create campaigns and templates. Workflows and segments are entirely new on the modern codebase.
5. Repoint your apps to the new host. Decommission legacy.

This is a real migration project, an easy evening or two of work. 

## Building from source

```bash
git clone https://github.com/ignytehq/plunk-mcp.git
cd plunk-mcp
npm install
npm run build
PLUNK_API_KEY=sk_... PLUNK_API_URL=https://your-plunk node dist/index.js
```

### Tests

```bash
npm test

```

## Keeping up with Plunk

`package.json` records the Plunk release this version was tested against (`plunkTested`). `npm run api-diff` compares Plunk's API at that release with its latest one, reading Plunk's source. It looks at routes, the permission each route needs, request schemas, API-key resources and enums, and flags every change that touches an endpoint a tool calls:

```bash
npm run api-diff                     # plunkTested -> latest Plunk release
npm run api-diff -- v0.19.0 v0.20.0  # any two tags
```

It exits 1 when something we call changed. A weekly scheduled agent runs it and follows [docs/plunk-release-watch.md](docs/plunk-release-watch.md). When Plunk has released something new, the agent opens a `plunk-api` issue, plus a draft PR when a tool needs fixing. It never merges or releases.

## Contributing

Issues and PRs welcome. If an endpoint responds unexpectedly, please include:

- Which Plunk version you're running (`docker inspect <container> | grep Image` plus the tag)
- The endpoint path that misbehaved
- The full error message

## License

MIT. See [LICENSE](./LICENSE).

## Acknowledgements

[Plunk](https://github.com/useplunk/plunk) and [Driaug Aerts](https://github.com/sponsors/driaug), for being open source. Anthropic, for the [Model Context Protocol](https://modelcontextprotocol.io).
