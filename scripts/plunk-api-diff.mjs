#!/usr/bin/env node
// Compares Plunk's HTTP API between two release tags and says which changes
// touch endpoints this MCP calls.
//
//   node scripts/plunk-api-diff.mjs                  # tested version -> latest release
//   node scripts/plunk-api-diff.mjs v0.19.0 v0.20.0  # any two tags
//   node scripts/plunk-api-diff.mjs --json ...       # machine-readable
//   PLUNK_REPO=../plunk node scripts/...             # read tags from a local clone, no download
//
// It reads Plunk's source, not its docs: the @Controller/@Get/... decorators in
// apps/api/src/controllers, the requirePermission() on each route, the zod
// schemas in packages/shared/src/schemas, the API-key resources, and the enums
// in the Prisma schema. Endpoints "we call" come from plunk.get/post/... calls
// in src/. Exit code: 0 nothing we use changed, 1 something we use changed,
// 2 the script itself failed.

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "useplunk/plunk";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---------- fetching ----------

function sh(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...opts });
}

async function latestRelease() {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: ghHeaders() });
  if (!res.ok) throw new Error(`GitHub releases/latest: HTTP ${res.status}`);
  return (await res.json()).tag_name;
}

function ghHeaders() {
  const h = { accept: "application/vnd.github+json", "user-agent": "plunk-mcp-api-diff" };
  const t = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (t) h.authorization = `Bearer ${t}`;
  return h;
}

const PARTS = ["apps/api/src/controllers", "packages/shared/src", "packages/db/prisma"];

async function fetchTag(tag, cache) {
  const dir = join(cache, tag);
  if (existsSync(join(dir, "apps"))) return dir;
  mkdirSync(dir, { recursive: true });
  // A local clone of useplunk/plunk (PLUNK_REPO) avoids the download.
  const repo = process.env.PLUNK_REPO;
  if (repo) {
    try { sh("git", ["-C", repo, "rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], { stdio: ["ignore", "pipe", "ignore"] }); }
    catch { sh("git", ["-C", repo, "fetch", "--quiet", "origin", "tag", tag]); }
    const tar = join(cache, `${tag}.tar`);
    sh("git", ["-C", repo, "archive", "--format=tar", "-o", tar, tag, ...PARTS]);
    sh("tar", ["-xf", tar, "-C", dir]);
    rmSync(tar);
    return dir;
  }
  const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/refs/tags/${tag}`, { headers: { "user-agent": "plunk-mcp-api-diff" } });
  if (!res.ok) throw new Error(`download ${tag}: HTTP ${res.status}`);
  const tgz = join(cache, `${tag}.tar.gz`);
  writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
  // Only the parts we read; --strip-components drops the "plunk-0.20.0/" prefix.
  const prefix = sh("tar", ["-tzf", tgz]).split("\n")[0].split("/")[0];
  sh("tar", ["-xzf", tgz, "-C", dir, "--strip-components=1", ...PARTS.map(p => `${prefix}/${p}`)]);
  rmSync(tgz);
  return dir;
}

// ---------- parsing Plunk ----------

function walk(dir, ext) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "__tests__" || name === "node_modules") continue;
    if (statSync(p).isDirectory()) out.push(...walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

const joinPath = (...parts) => "/" + parts.flatMap(p => p.split("/")).filter(Boolean).join("/");
// Route params of any name compare equal: /contacts/:id == /contacts/:contactId.
const shape = path => path.toLowerCase().replace(/\/:[^/]+/g, "/:x");

function parseRoutes(root) {
  const routes = [];
  for (const file of walk(join(root, "apps/api/src/controllers"), ".ts")) {
    const src = readFileSync(file, "utf8");
    const ctrl = src.match(/@Controller\(\s*['"`]([^'"`]*)['"`]\s*\)/);
    if (!ctrl) continue;
    const re = /@(Get|Post|Put|Patch|Delete)\(\s*['"`]([^'"`]*)['"`]\s*\)/g;
    const hits = [...src.matchAll(re)];
    hits.forEach((m, i) => {
      // The method body runs from this decorator to the next one.
      const body = src.slice(m.index, hits[i + 1]?.index ?? src.length);
      const perms = [...body.matchAll(/requirePermission\(\s*['"](\w+)['"]\s*,\s*['"](\w+)['"]\s*\)/g)].map(p => `${p[1]}:${p[2]}`);
      // The route's guards: the @Middleware([...]) list between this decorator and the method.
      const head = body.slice(0, body.search(/\n\s*(private|public|protected|async)\s/) >>> 0);
      const mw = head.match(/@Middleware\(\s*\[([\s\S]*?)\]\s*\)/)?.[1] ?? "";
      let guards = mw.replace(/'[^']*'|"[^"]*"/g, "");
      while (/\([^()]*\)/.test(guards)) guards = guards.replace(/\([^()]*\)/g, "");
      const auth = [...guards.matchAll(/([A-Za-z_][\w.]*)/g)].map(a => a[1]).filter(a => a !== "requirePermission");
      const schemas = [...new Set([...body.matchAll(/\b(\w+Schemas)\.(\w+)/g)].map(s => `${s[1]}.${s[2]}`))];
      const path = joinPath(ctrl[1], m[2]);
      routes.push({
        method: m[1].toUpperCase(), path, key: `${m[1].toUpperCase()} ${shape(path)}`,
        file: relative(root, file), perms: [...new Set(perms)], auth: [...new Set(auth)], schemas,
      });
    });
  }
  return new Map(routes.map(r => [r.key, r]));
}

// Top-level `export const XSchemas = { key: expr, ... }` -> "XSchemas.key" -> text.
function parseSchemas(root) {
  const out = new Map();
  for (const file of walk(join(root, "packages/shared/src"), ".ts")) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/export const (\w+Schemas)\s*=\s*\{/g)) {
      let i = m.index + m[0].length, depth = 1, keyStart = i;
      const entries = [];
      for (; i < src.length && depth > 0; i++) {
        const c = src[i];
        if (c === "'" || c === '"' || c === "`") { i = skipString(src, i); continue; }
        if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); continue; }
        if ("{([".includes(c)) depth++;
        else if ("})]".includes(c)) depth--;
        if ((c === "," && depth === 1) || depth === 0) {
          entries.push(src.slice(keyStart, depth === 0 ? i : i).trim());
          keyStart = i + 1;
        }
      }
      for (const e of entries) {
        const km = e.match(/^(?:\/\*[\s\S]*?\*\/\s*)?(\w+)\s*:/);
        if (km) out.set(`${m[1]}.${km[1]}`, normalize(e.slice(e.indexOf(":") + 1)));
      }
    }
  }
  return out;
}

function skipString(src, i) {
  const q = src[i];
  for (i++; i < src.length; i++) {
    if (src[i] === "\\") i++;
    else if (src[i] === q) return i;
  }
  return i;
}

const normalize = s => s.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "")
  .split("\n").map(l => l.trim()).filter(Boolean).join("\n");

function parseApiKeyResources(root) {
  const p = join(root, "packages/shared/src/api-key-permissions.ts");
  if (!existsSync(p)) return new Map();
  const src = readFileSync(p, "utf8");
  return new Map([...src.matchAll(/\{\s*id:\s*'(\w+)'[^}]*levels:\s*\[([^\]]*)\]/g)]
    .map(m => [m[1], m[2].replace(/['\s]/g, "")]));
}

function parseEnums(root) {
  const p = join(root, "packages/db/prisma/schema.prisma");
  const out = new Map();
  if (!existsSync(p)) return out;
  for (const m of readFileSync(p, "utf8").matchAll(/enum (\w+)\s*\{([^}]*)\}/g)) {
    out.set(m[1], m[2].split("\n").map(l => l.replace(/\/\/.*/, "").trim().split(/\s/)[0]).filter(Boolean));
  }
  return out;
}

function snapshot(root) {
  return { routes: parseRoutes(root), schemas: parseSchemas(root), keys: parseApiKeyResources(root), enums: parseEnums(root) };
}

// ---------- what we call ----------

// Read the first argument of each plunk.<method>( call. Template expressions
// that fill a path segment become ":x"; ones appended to it (query strings) go.
function literalAt(src, i) {
  while (/\s/.test(src[i])) i++;
  const q = src[i];
  if (q === "'" || q === '"') return src.slice(i + 1, skipString(src, i));
  if (q !== "`") return null;
  let out = "";
  for (i++; i < src.length && src[i] !== "`"; i++) {
    if (src[i] === "$" && src[i + 1] === "{") {
      let depth = 1;
      for (i += 2; depth > 0; i++) {
        if ("'\"`".includes(src[i])) i = skipString(src, i);
        else if (src[i] === "{") depth++;
        else if (src[i] === "}") depth--;
      }
      i--;
      out += out.endsWith("/") ? ":x" : "";
    } else out += src[i];
  }
  return out;
}

function ourEndpoints() {
  const used = new Map();
  for (const file of walk(join(ROOT, "src"), ".ts")) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/plunk\.(get|post|put|patch|delete|publicPost|upload)\(/g)) {
      const path = literalAt(src, m.index + m[0].length);
      if (path === null) continue;
      const method = ({ publicPost: "post", upload: "post" }[m[1]] ?? m[1]).toUpperCase();
      const key = `${method} ${shape(path.split("?")[0])}`;
      used.set(key, [...new Set([...(used.get(key) ?? []), relative(ROOT, file)])]);
    }
  }
  return used;
}

// The route a call of ours lands on: same method, same segment count, every
// literal segment equal or matched by a route param. Most literal segments wins,
// as Express would pick /contacts/fields over /contacts/:id.
function landsOn(callKey, routes) {
  const [method, path] = callKey.split(" ");
  const segs = path.split("/");
  let best = null, bestScore = -1;
  for (const [k, r] of routes) {
    if (r.method !== method) continue;
    const rs = shape(r.path).split("/");
    if (rs.length !== segs.length) continue;
    let score = 0, ok = true;
    for (let i = 0; i < rs.length && ok; i++) {
      if (rs[i] === segs[i]) score += rs[i] === ":x" ? 0 : 1;
      else if (rs[i] !== ":x") ok = false;
    }
    if (ok && score > bestScore) { best = k; bestScore = score; }
  }
  return best;
}

// ---------- diffing ----------

function textDiff(a, b) {
  const dir = mkdtempSync(join(tmpdir(), "pad-"));
  writeFileSync(join(dir, "old"), a + "\n");
  writeFileSync(join(dir, "new"), b + "\n");
  try { sh("diff", ["-U1", join(dir, "old"), join(dir, "new")]); return ""; }
  catch (e) { return String(e.stdout).split("\n").slice(2).join("\n").trimEnd(); }
  finally { rmSync(dir, { recursive: true }); }
}

const sameList = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

function compare(oldS, newS, calls) {
  const r = { removed: [], added: [], changed: [], schemas: [], keys: [], enums: [], unmatched: [] };
  const used = new Set();
  for (const c of calls.keys()) for (const s of [oldS, newS]) { const k = landsOn(c, s.routes); if (k) used.add(k); }

  for (const [k, o] of oldS.routes) {
    const n = newS.routes.get(k);
    if (!n) { r.removed.push({ ...o, used: used.has(k) }); continue; }
    const why = [];
    if (!sameList(o.perms, n.perms)) why.push(`permission ${o.perms.join(",") || "none"} -> ${n.perms.join(",") || "none"}`);
    if (!sameList(o.auth, n.auth)) why.push(`auth ${o.auth.join(",") || "none"} -> ${n.auth.join(",") || "none"}`);
    if (!sameList(o.schemas, n.schemas)) why.push(`schemas ${o.schemas.join(",") || "none"} -> ${n.schemas.join(",") || "none"}`);
    if (why.length) r.changed.push({ ...n, why, used: used.has(k) });
  }
  for (const [k, n] of newS.routes) if (!oldS.routes.has(k)) r.added.push({ ...n, used: used.has(k) });

  // Which routes each schema feeds, so a schema change can be traced to a tool.
  const feeds = new Map();
  for (const [k, route] of newS.routes) for (const s of route.schemas) feeds.set(s, [...(feeds.get(s) ?? []), k]);
  for (const [k, route] of oldS.routes) for (const s of route.schemas) if (!newS.routes.has(k)) feeds.set(s, [...(feeds.get(s) ?? []), k]);
  const names = new Set([...oldS.schemas.keys(), ...newS.schemas.keys()]);
  for (const name of [...names].sort()) {
    const a = oldS.schemas.get(name), b = newS.schemas.get(name);
    if (a === b) continue;
    const routes = feeds.get(name) ?? [];
    r.schemas.push({
      name, status: a === undefined ? "added" : b === undefined ? "removed" : "changed",
      routes, used: routes.some(k => used.has(k)), diff: a && b ? textDiff(a, b) : "",
    });
  }

  for (const id of new Set([...oldS.keys.keys(), ...newS.keys.keys()])) {
    const a = oldS.keys.get(id), b = newS.keys.get(id);
    if (a !== b) r.keys.push({ id, from: a ?? "(none)", to: b ?? "(none)" });
  }
  for (const name of new Set([...oldS.enums.keys(), ...newS.enums.keys()])) {
    const a = oldS.enums.get(name) ?? [], b = newS.enums.get(name) ?? [];
    const add = b.filter(v => !a.includes(v)), del = a.filter(v => !b.includes(v));
    if (add.length || del.length) r.enums.push({ name, added: add, removed: del });
  }
  // A call of ours that matches no route in the NEW release is broken whatever the diff says.
  for (const [c, files] of calls) if (!landsOn(c, newS.routes)) r.unmatched.push({ key: c, files });
  return r;
}

// ---------- report ----------

function report(from, to, r, used) {
  const L = [];
  const usedRoute = x => x.used ? " **(we call this)**" : "";
  const breaking = r.unmatched.length + r.removed.filter(x => x.used).length +
    r.changed.filter(x => x.used).length + r.schemas.filter(x => x.used).length;
  L.push(`# Plunk API changes ${from} -> ${to}`, "");
  L.push(`We call ${used.size} endpoints. ${breaking ? `**${breaking} change(s) touch them.**` : "None of the changes touch them."}`, "");

  if (r.unmatched.length) {
    L.push(`## Calls that no longer match a route in ${to}`, "");
    for (const u of r.unmatched) L.push(`- \`${u.key}\` (${u.files.join(", ")})`);
    L.push("");
  }
  const section = (title, items, fmt) => { if (items.length) { L.push(`## ${title}`, "", ...items.map(fmt), ""); } };
  section("Routes removed", r.removed, x => `- \`${x.method} ${x.path}\`${usedRoute(x)}`);
  section("Routes changed", r.changed, x => `- \`${x.method} ${x.path}\`${usedRoute(x)}: ${x.why.join("; ")}`);
  section("Request schemas changed", r.schemas, x =>
    `- \`${x.name}\` ${x.status}${x.used ? " **(feeds a route we call)**" : ""}${x.routes.length ? ` — ${x.routes.map(k => `\`${k}\``).join(", ")}` : ""}` +
    (x.diff ? `\n\n  \`\`\`diff\n${x.diff.split("\n").map(l => "  " + l).join("\n")}\n  \`\`\`` : ""));
  section("API-key resources changed", r.keys, x => `- \`${x.id}\`: ${x.from} -> ${x.to}`);
  section("Enums changed", r.enums, x => `- \`${x.name}\`${x.added.length ? ` +${x.added.join(", +")}` : ""}${x.removed.length ? ` -${x.removed.join(", -")}` : ""}`);
  section("Routes added (candidates for new tools)", r.added.filter(x => !/^\/(auth|users|oauth|google|github|authentik|config|webhooks|unsubscribe)\b/.test(x.path)),
    x => `- \`${x.method} ${x.path}\` ${x.perms.join(",")} ${x.schemas.length ? `(${x.schemas.join(", ")})` : ""}`.trimEnd());
  if (!r.removed.length && !r.changed.length && !r.schemas.length && !r.keys.length && !r.enums.length && !r.added.length && !r.unmatched.length) {
    L.push("No API changes found in controllers, schemas, API-key resources or enums.", "");
  }
  L.push("_Response shapes are not compared: they come from services and Prisma models. Check the release notes for those._");
  return { text: L.join("\n"), breaking };
}

// ---------- main ----------

async function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const tags = args.filter(a => !a.startsWith("--"));
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const from = tags[0] ?? (pkg.plunkTested ? `v${pkg.plunkTested.replace(/^v/, "")}` : null);
  if (!from) throw new Error("no tag given and package.json has no plunkTested");
  const to = tags[1] ?? await latestRelease();

  const cache = process.env.PLUNK_SRC_CACHE ?? join(tmpdir(), "plunk-src");
  mkdirSync(cache, { recursive: true });
  const [a, b] = await Promise.all([fetchTag(from, cache), fetchTag(to, cache)]);
  const used = ourEndpoints();
  const r = compare(snapshot(a), snapshot(b), used);
  const { text, breaking } = report(from, to, r, used);

  if (json) console.log(JSON.stringify({ from, to, breaking, ...r }, null, 2));
  else console.log(text);
  process.exitCode = breaking ? 1 : 0;
}

main().catch(e => { console.error(`plunk-api-diff: ${e.message}`); process.exitCode = 2; });
