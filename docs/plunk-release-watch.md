# Plunk release watch

Instructions for the weekly scheduled agent that keeps plunk-mcp in step with Plunk. People can
follow them too. The rule throughout: **report and propose; never merge, tag, publish or release.**

Use `gh api` (REST) for everything on GitHub. Claude Code cloud sessions block GraphQL, which
`gh release`, `gh issue` and `gh pr` use.

## 1. Is there anything new?

```bash
gh api repos/useplunk/plunk/releases/latest --jq '.tag_name'   # latest non-prerelease
node -p "require('./package.json').plunkTested"
```

- If the latest release's tag (without the `v`) equals `plunkTested`, **stop. Write nothing, open nothing.**
- Ignore prereleases.
- If an issue labelled `plunk-api` whose title starts with `Plunk <tag>` already exists, open or
  closed, **stop**: that release has been handled.
  (`gh api -X GET repos/ignytehq/plunk-mcp/issues -f labels=plunk-api -f state=all --jq '.[].title'`)

## 2. Measure

```bash
npm ci
PLUNK_REPO=../plunk npm run api-diff -- v<plunkTested> <latest tag>   # exit 1 = something we call changed
```

`PLUNK_REPO` points at a clone of useplunk/plunk, if one is checked out beside this repo. Without
it, the script downloads the two tags from GitHub.

Read the release notes of **every** Plunk release after `plunkTested` up to the latest
(`gh api repos/useplunk/plunk/releases --jq '.[] | select(.prerelease|not) | .tag_name'`, then
`gh api repos/useplunk/plunk/releases/tags/<tag> --jq .body`). The
script compares routes, route permissions, request schemas, API-key resources and Prisma enums. It
does **not** see response shapes, so a release note that mentions a changed response, a renamed
field, or new pagination needs a look at Plunk's controller or service code for that endpoint
(`git -C ../plunk show <tag>:<path>`, or `gh api repos/useplunk/plunk/contents/<path>?ref=<tag>`).

## 3. Triage

Sort every change into one of these:

- **Breaks a tool.** The change stops a tool working or makes it wrong:
  - a call under "Calls that no longer match a route"
  - a route we call that was removed
  - a request schema we send that gained a required field or dropped one we send
  - an enum value we send that was removed
  - a response field a tool reads or documents that changed

  Confirm each one by reading the tool in `src/tools/`; the script errs on the side of flagging.
- **Changes behaviour.** Nothing breaks, but the tool's description, the README or the permission notes
  should say something different. For example, a route moved from reading to writing, or a destructive
  route gained a new effect: update the tool's description in `src/tools/`, its row in
  `src/annotations.ts`, and the README's "Safety" section. A route that now needs a different
  API-key permission needs no code change, because Plunk's refusal names the permission. Do list it.
- **New capability.** Added routes or schema fields worth a tool or a parameter. List them; do
  **not** build new tools. That is a product decision for a person.
- **Irrelevant.** Dashboard-only routes (auth, users, billing, OAuth, members), internal refactors.
  Mention the count, nothing more.

## 4. Report: always an issue

Open one issue with `gh api repos/ignytehq/plunk-mcp/issues -f title=... -F body=@issue.md -f 'labels[]=plunk-api' -f 'labels[]=tech-debt'`:

- Title: `Plunk <tag>: API changes` (`Plunk <tag>: no API changes` if the diff is empty)
- Labels: `plunk-api`, `tech-debt`
- Body:
  1. One-paragraph verdict.
  2. The four triage lists, each item naming the tool(s) affected.
  3. Links to the Plunk release(s).
  4. The full `api-diff` output inside `<details>`.

  Plain, specific, no filler.

## 5. Fix: a draft PR, only when the work is clear

Branch `plunk-<tag>` from the default branch. Then:

- **Breaks or behaviour changes found:** fix the tools, update descriptions and README, add or adjust
  tests in `test/`. `npm test` must pass.
- **Every case:** set `plunkTested` to the new version, and add a `CHANGELOG.md` entry under
  `[Unreleased]` saying what changed and that it was checked against `<tag>`.
- If a fix needs a decision, don't guess. For example, Plunk removed a capability with no
  replacement, or a change would break users on older Plunk versions. Leave it out of the PR and
  ask in the issue.

Push the branch, then open the PR as a **draft**:
`gh api repos/ignytehq/plunk-mcp/pulls -f title=... -f head=plunk-<tag> -f base=main -F draft=true -F body=@pr.md`.
Put `Closes #<issue>` and the test result in the body. Then comment the PR link on the issue
(`gh api repos/ignytehq/plunk-mcp/issues/<n>/comments -f body=...`).

## Never

- Merge, push to `main` or `v3`, tag, `npm publish`, create or edit a GitHub release, or push a Docker
  image.
- Raise the minimum Plunk version without saying so first in the issue. A raised minimum is a
  breaking change for users, and a person decides it.
- Contact a live Plunk instance or use any API key. Everything here comes from source and release notes.
- Copy code from the official `@plunk/mcp` package: it is AGPL, and this repo is MIT.
