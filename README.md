# plunk-mcp

An unofficial [Model Context Protocol](https://modelcontextprotocol.io) server for [Plunk](https://useplunk.com), the open-source self-hosted email platform. Gives Claude (and any MCP client) tools for transactional email, contacts, campaigns, segments, templates, workflows, events, and analytics — **84 tools** across the full Plunk API surface.

> **Not affiliated with Plunk.** This is a community wrapper around Plunk's HTTP API, built and maintained by [Ignyte](https://github.com/ignytehq).

## Why this exists

Plunk's official Node SDK only exposes `track` and `send`. Meanwhile, the modern Plunk codebase has quietly grown into a full email automation platform — workflows, segments, templates, analytics, the works. This MCP closes that gap by exposing every endpoint Claude can usefully call.

## Requirements

- **Plunk:** [`useplunk/plunk`](https://github.com/useplunk/plunk) — the actively developed codebase, distributed as `ghcr.io/useplunk/plunk`. Self-hosted or managed at [useplunk.com](https://useplunk.com).
- **Not supported:** the legacy `driaug/plunk` Docker image. That codebase has been migrated to the `useplunk` org and the original repo no longer exists; the legacy image was last updated in October 2025 and is effectively abandonware. If you're on legacy, see [Migrating from legacy](#migrating-from-legacy-driaugplunk) below.
- **Node.js:** ≥ 18 (for the `fetch` global; only relevant if running from source).

## Install

Add to your Claude Desktop / Claude Code config (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS, or `~/.claude.json`):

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

Restart Claude. That's it.

### Multiple Plunk projects

Plunk API keys are project-scoped. To use multiple projects, register multiple MCP servers, each with its own key:

```json
{
  "mcpServers": {
    "plunk-acme": {
      "command": "npx",
      "args": ["-y", "@ignytehq/plunk-mcp"],
      "env": {
        "PLUNK_API_KEY": "sk_acme_...",
        "PLUNK_API_URL": "https://plunk.acme.com"
      }
    },
    "plunk-personal": {
      "command": "npx",
      "args": ["-y", "@ignytehq/plunk-mcp"],
      "env": {
        "PLUNK_API_KEY": "sk_personal_...",
        "PLUNK_API_URL": "https://plunk.example.com"
      }
    }
  }
}
```

Claude sees them as separate tool namespaces — clean separation, no risk of cross-project mistakes.

## Configuration

| Env var | Required | Default | Description |
|---|---|---|---|
| `PLUNK_API_KEY` | yes | — | Secret API key (starts with `sk_`) from your Plunk project settings. |
| `PLUNK_API_URL` | no | `https://api.useplunk.com` | Base URL of your Plunk API. For self-hosted instances, point at the API host (e.g. `https://api.plunk.example.com` or `https://plunk.example.com/api`, depending on how your reverse proxy is set up). |
| `PLUNK_SKIP_CAPABILITY_DETECTION` | no | `false` | Set to `true` to skip startup capability probing and expose all 84 tools regardless of what your Plunk instance actually supports. Useful for debugging. |

## Tool catalog

84 tools across 11 categories. At startup, the MCP probes one endpoint per category and only registers tools whose category responds — so on older `useplunk/plunk` releases that haven't yet shipped a given feature, the corresponding tools are hidden rather than failing at call time.

| Category | Tools | Highlights |
|---|---|---|
| Transactional | 3 | `send_transactional`, `track_event`, `verify_email` |
| Contacts | 18 | CRUD + bulk import/subscribe/unsubscribe/delete + custom field management |
| Campaigns | 10 | Full lifecycle: list/get/create/update/delete/duplicate/send/cancel/test/stats |
| Segments | 10 | Dynamic + static segments, full member management, recompute |
| Templates | 7 | Reusable email templates, referenced from sends/campaigns/workflows |
| Workflows | 16 | Steps, transitions, executions — full automation builder |
| Events | 6 | Read API: history, stats, names, usage, delete |
| Domains | 4 | Add/verify/delete sending domains |
| Activity | 5 | Activity feed, stats, upcoming sends |
| Analytics | 4 | Timeseries, top campaigns, top events |
| Uploads | 1 | Image uploads for templates/campaigns |

Tool names follow the pattern `plunk_<verb>_<resource>` — examples:

- `plunk_send_transactional` — send a one-off email
- `plunk_track_event` — fire an event (drives workflows + segment filters)
- `plunk_create_workflow` + `plunk_add_workflow_step` + `plunk_start_workflow_execution`
- `plunk_create_segment` (with full filter-condition schema)
- `plunk_get_analytics_timeseries`, `plunk_get_top_campaigns`

Each tool has a typed input schema (Zod-derived JSON Schema) so Claude knows exactly what arguments to pass.

## Migrating from legacy `driaug/plunk`

If you're currently running `driaug/plunk:latest` (or any tag from that image), this MCP won't fully work — the legacy codebase exposes a different, much smaller API surface. Migration path:

1. **Stand up the new image** (`ghcr.io/useplunk/plunk:latest`) on a separate host or subdomain so you don't disrupt your current sender. The official guide is at [docs.useplunk.com/self-hosting/introduction](https://docs.useplunk.com/self-hosting/introduction).
2. **Re-create your project** on the new instance and grab a fresh `sk_*` API key. (DB schemas differ; there's no in-place upgrade path between the two codebases.)
3. **Export contacts** from the legacy instance (dashboard CSV export) and import via `plunk_import_contacts` on the new instance once this MCP is connected.
4. **Re-create campaigns/templates** as needed. Workflows and segments are entirely new on the modern codebase.
5. **Repoint your apps** to the new host and decommission the legacy stack.

This is a real migration project (an evening or two of work), not a `docker pull`.

## Building from source

```bash
git clone https://github.com/ignytehq/plunk-mcp.git
cd plunk-mcp
npm install
npm run build
PLUNK_API_KEY=sk_... PLUNK_API_URL=https://your-plunk node dist/index.js
```

## Contributing

Issues and PRs welcome. If you find an endpoint that responds unexpectedly, please open an issue with:

- The Plunk version (`docker inspect <container> | grep Image` plus the tag)
- The endpoint path that failed
- The full error message

## License

MIT — see [LICENSE](./LICENSE).

## Acknowledgements

- [Plunk](https://github.com/useplunk/plunk) and [Driaug Aerts](https://github.com/sponsors/driaug) — for being open source in the first place.
- Anthropic — for the [Model Context Protocol](https://modelcontextprotocol.io).
