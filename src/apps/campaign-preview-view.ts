/**
 * The page a host shows for a campaign, kept as one string so the build stays
 * plain `tsc` with nothing to copy. No backticks or `${` inside it.
 *
 * The campaign's HTML is untrusted. Three things hold it, each enough alone
 * for scripts and remote loads:
 *   1. `<iframe sandbox="">`: no scripts, forms, popups or access to this page.
 *   2. A content security policy inside that frame, on top of the host's,
 *      allowing only inline styles and embedded images.
 *   3. `clean()`, which drops active elements and every address before the
 *      markup gets there. It is also what stops a link from navigating the frame.
 *
 * Remote images are never loaded: a campaign's images can count an open or
 * reveal the reader's address. They become placeholders of the same size.
 */
export const CAMPAIGN_PREVIEW_HTML = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Campaign preview</title>
<style>
:root {
  color-scheme: light dark;
  --bg: var(--color-background-primary, light-dark(#ffffff, #1f1f1e));
  --bg-soft: var(--color-background-secondary, light-dark(#f5f4f0, #2b2b29));
  --fg: var(--color-text-primary, light-dark(#1a1a19, #f5f4f0));
  --fg-soft: var(--color-text-secondary, light-dark(#5c5b57, #b8b6ae));
  --line: var(--color-border-tertiary, light-dark(#dedcd4, #42413d));
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg);
  font: 14px/1.45 var(--font-sans, system-ui, sans-serif); }
header { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; }
h1 { margin: 0; font-size: 17px; line-height: 1.3; font-weight: 600; overflow-wrap: anywhere; }
#project { margin: 0 0 2px; font-size: 12px; color: var(--fg-soft); }
#status { flex: none; padding: 2px 9px; border-radius: 99px; font-size: 12px; font-weight: 500;
  background: var(--bg-soft); color: var(--fg); }
#status[data-s="SCHEDULED"], #status[data-s="SENDING"] {
  background: var(--color-background-info, light-dark(#e3eefb, #1d3a5c)); color: var(--color-text-info, light-dark(#174a82, #b5d4f7)); }
#status[data-s="SENT"] {
  background: var(--color-background-success, light-dark(#e2f2e1, #1f4323)); color: var(--color-text-success, light-dark(#22592a, #b4e0b5)); }
#status[data-s="CANCELLED"] {
  background: var(--color-background-danger, light-dark(#fbe6e4, #562320)); color: var(--color-text-danger, light-dark(#8c241c, #f5bdb7)); }
dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 14px; margin: 12px 0; }
dt { color: var(--fg-soft); }
dd { margin: 0; overflow-wrap: anywhere; }
#subject { font-weight: 600; }
#bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; justify-content: space-between; margin-bottom: 8px; }
#sizes { display: flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--bg-soft); }
button { font: inherit; font-size: 13px; color: var(--fg-soft); background: none; border: 0; border-radius: 6px;
  padding: 4px 10px; min-height: 28px; cursor: pointer; }
button:hover { color: var(--fg); }
button[aria-pressed="true"] { background: var(--bg); color: var(--fg); }
button:focus-visible { outline: 2px solid var(--color-ring-primary, #3b82d6); outline-offset: 1px; }
#full { border: 1px solid var(--line); }
#stage { border: 1px solid var(--line); border-radius: 8px; overflow: hidden; background: var(--bg-soft); }
#email { display: block; width: 100%; height: 480px; margin: 0 auto; border: 0; background: #fff; color-scheme: light; }
#stage.mobile #email { width: 375px; max-width: 100%; }
#plain { margin: 0; padding: 16px; max-height: 480px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
#notes { margin: 8px 0 0; padding: 0; list-style: none; font-size: 12px; color: var(--fg-soft); }
#message { margin: 0; color: var(--fg-soft); overflow-wrap: anywhere; }
@media (max-width: 460px) { #sizes { display: none; } }
html.full, html.full body { height: 100%; }
html.full #view { height: 100%; display: flex; flex-direction: column; }
html.full #stage { flex: 1; min-height: 200px; }
html.full #email { height: 100%; }
html.full #plain { max-height: 100%; }
</style>
</head>
<body>
<p id="message" role="status">Loading the campaign…</p>
<main id="view" hidden>
  <header>
    <div><p id="project" hidden></p><h1 id="name"></h1></div>
    <span id="status"></span>
  </header>
  <dl>
    <dt>Subject</dt><dd id="subject"></dd>
    <dt>From</dt><dd id="from"></dd>
    <dt class="reply">Reply to</dt><dd class="reply" id="reply"></dd>
    <dt>To</dt><dd id="to"></dd>
    <dt class="when" id="whenLabel"></dt><dd class="when" id="when"></dd>
  </dl>
  <div id="bar">
    <div id="sizes" role="group" aria-label="Preview width">
      <button type="button" id="desktop" aria-pressed="true">Desktop</button>
      <button type="button" id="mobile" aria-pressed="false">Mobile</button>
    </div>
    <button type="button" id="full" hidden>Full screen</button>
  </div>
  <div id="stage">
    <iframe id="email" sandbox="" referrerpolicy="no-referrer" title="Email content"></iframe>
    <pre id="plain" tabindex="0" hidden></pre>
  </div>
  <ul id="notes"></ul>
</main>
<script>
(function () {
  "use strict";
  var MODES = ["inline", "fullscreen"];
  var context = {}, args = {}, current = null, plainText = "", nextId = 1, waiting = {};
  var $ = function (id) { return document.getElementById(id); };

  // ---- talking to the host: JSON-RPC over postMessage ----

  function post(message) {
    message.jsonrpc = "2.0";
    window.parent.postMessage(message, "*");
  }
  function request(method, params, done) {
    var id = nextId++;
    waiting[id] = done;
    post({ id: id, method: method, params: params });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var m = event.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (!m.method) {
      var done = waiting[m.id];
      delete waiting[m.id];
      if (done && m.result) done(m.result);
      return;
    }
    var p = m.params || {};
    if (m.id !== undefined) {
      if (m.method === "ping" || m.method === "ui/resource-teardown") post({ id: m.id, result: {} });
      else post({ id: m.id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    if (m.method === "ui/notifications/tool-input") args = p.arguments || {};
    else if (m.method === "ui/notifications/tool-result") showResult(p);
    else if (m.method === "ui/notifications/tool-cancelled") say("The campaign was not loaded.");
    else if (m.method === "ui/notifications/host-context-changed") applyContext(p);
  });

  function applyContext(change) {
    Object.keys(change).forEach(function (k) { context[k] = change[k]; });
    var root = document.documentElement;
    if (context.theme === "light" || context.theme === "dark") root.style.colorScheme = context.theme;
    var variables = (change.styles && change.styles.variables) || {};
    Object.keys(variables).forEach(function (k) {
      if (k.indexOf("--") === 0 && variables[k]) root.style.setProperty(k, variables[k]);
    });
    var full = context.displayMode === "fullscreen";
    root.classList.toggle("full", full);
    $("full").hidden = (context.availableDisplayModes || []).indexOf(full ? "inline" : "fullscreen") < 0;
    $("full").textContent = full ? "Exit full screen" : "Full screen";
    if (current && change.locale + change.timeZone !== "undefinedundefined") show(current);
    resized();
  }

  var lastHeight = 0;
  function resized() {
    if (context.displayMode === "fullscreen") return;
    var height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height === lastHeight) return;
    lastHeight = height;
    post({ method: "ui/notifications/size-changed", params: { width: window.innerWidth, height: height } });
  }

  // ---- the campaign ----

  // Structured data when the host was given it. Otherwise the same record from
  // the text result, which is all a server sends when it cannot tell what the
  // host supports.
  function readCampaign(result) {
    var c = result.structuredContent;
    if (!c || typeof c.body !== "string") {
      var part = (result.content || []).filter(function (x) { return x.type === "text"; })[0];
      try { c = JSON.parse(part.text); } catch (e) { return null; }
      if (c && c.success !== undefined) c = c.data;
    }
    return c && typeof c === "object" && c.id ? c : null;
  }

  function showResult(result) {
    if (result.isError) {
      var part = (result.content || [])[0];
      return say("The campaign could not be loaded. " + ((part && part.text) || ""));
    }
    var c = readCampaign(result);
    if (c) show(c);
    else say("The campaign could not be shown here. The details are in the conversation.");
  }

  function say(text) {
    $("view").hidden = true;
    $("message").hidden = false;
    $("message").textContent = text;
    resized();
  }

  function count(n, one, many) {
    return n.toLocaleString(context.locale || undefined) + " " + (n === 1 ? one : many);
  }
  function date(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    try {
      return d.toLocaleString(context.locale || undefined,
        { dateStyle: "medium", timeStyle: "short", timeZone: context.timeZone || undefined });
    } catch (e) { return d.toLocaleString(); }
  }
  function audience(c) {
    var segment = c.segmentName || (c.segment && c.segment.name);
    if (c.audienceType === "ALL") return c.type === "TRANSACTIONAL" ? "all contacts" : "all subscribed contacts";
    if (c.audienceType === "SEGMENT") return segment ? 'segment "' + segment + '"' : "a segment";
    if (c.audienceType === "FILTERED") return "filtered contacts";
    return "";
  }
  function row(name, value) {
    Array.prototype.forEach.call(document.getElementsByClassName(name), function (e) { e.hidden = !value; });
  }

  function show(c) {
    current = c;
    var project = c.project || args.project;
    $("project").hidden = !project;
    $("project").textContent = project ? "Project: " + project : "";
    $("name").textContent = c.name || c.id;
    var status = String(c.status || "");
    $("status").hidden = !status;
    $("status").setAttribute("data-s", status);
    $("status").textContent = status.charAt(0) + status.slice(1).toLowerCase();
    $("subject").textContent = c.subject || "(no subject)";
    $("from").textContent = c.fromName ? c.fromName + " <" + c.from + ">" : c.from || "(no sender)";
    $("reply").textContent = c.replyTo || "";
    row("reply", c.replyTo);
    var who = audience(c);
    $("to").textContent = typeof c.totalRecipients === "number"
      ? count(c.totalRecipients, "recipient", "recipients") + (who ? " (" + who + ")" : "")
      : who || "Unknown";
    var when = c.sentAt || (status === "SCHEDULED" && c.scheduledFor);
    $("whenLabel").textContent = c.sentAt ? "Sent" : "Scheduled";
    $("when").textContent = when ? date(when) : "";
    row("when", when);

    var email = clean(String(c.body || ""));
    plainText = email.text;
    $("email").srcdoc = email.html;

    var notes = [];
    if (email.blocked) {
      notes.push(count(email.blocked, "remote image is", "remote images are") +
        " not loaded here, because loading one can count as an open.");
    }
    if (/\{\{/.test((c.subject || "") + (c.body || ""))) {
      notes.push("Placeholders in {{double braces}} are filled in for each recipient when the campaign sends.");
    }
    if (c.type === "MARKETING") notes.push("Plunk adds its unsubscribe footer when the campaign sends.");
    $("notes").textContent = "";
    notes.forEach(function (text) {
      var li = document.createElement("li");
      li.textContent = text;
      $("notes").appendChild(li);
    });

    $("message").hidden = true;
    $("view").hidden = false;
    resized();
  }

  // ---- making the email safe to show ----

  var DROP = "script,iframe,frame,frameset,object,embed,applet,portal,base,link,meta,template";
  var ADDRESSES = ["src", "srcset", "href", "xlink:href", "background", "poster", "data", "action",
    "formaction", "ping", "longdesc", "cite", "manifest", "srcdoc", "target"];
  var POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'";

  function placeholder(img) {
    var size = function (name, otherwise) {
      var n = parseInt(img.style[name] || img.getAttribute(name), 10);
      var percent = /%/.test(img.style[name] || img.getAttribute(name) || "");
      return n >= 0 && !percent ? Math.min(n, 4000) : otherwise;
    };
    var w = size("width", 600), h = size("height", Math.round(Math.min(w, 600) / 3));
    var label = (img.getAttribute("alt") || "Image").slice(0, 60).replace(/[&<>"']/g, function (ch) {
      return "&#" + ch.charCodeAt(0) + ";";
    });
    return "data:image/svg+xml," + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">' +
      '<rect width="100%" height="100%" fill="#e9e8e4"/>' +
      (w >= 60 && h >= 24
        ? '<text x="50%" y="50%" text-anchor="middle" dominant-baseline="middle" fill="#5c5b57" ' +
          'font-family="system-ui,sans-serif" font-size="13">' + label + "</text>"
        : "") + "</svg>");
  }

  function clean(html) {
    // A DOMParser document runs nothing and loads nothing.
    var doc = new DOMParser().parseFromString(html, "text/html");
    var blocked = 0;
    Array.prototype.forEach.call(doc.querySelectorAll(DROP), function (e) { e.remove(); });
    Array.prototype.forEach.call(doc.querySelectorAll("*"), function (e) {
      var isImage = e.localName === "img";
      var source = isImage ? (e.getAttribute("src") || "").trim() : "";
      var remote = isImage && !/^data:image\//i.test(source);
      if (e.localName === "a" && e.hasAttribute("href")) {
        // The address stays readable on hover; the link itself goes nowhere.
        e.setAttribute("title", e.getAttribute("href"));
        e.setAttribute("data-link", "");
      }
      Array.prototype.slice.call(e.attributes).forEach(function (a) {
        var name = a.name.toLowerCase();
        if (name.indexOf("on") === 0 || (ADDRESSES.indexOf(name) >= 0 && !(isImage && name === "src" && !remote))) {
          e.removeAttribute(a.name);
        }
      });
      if (remote) {
        blocked++;
        e.setAttribute("src", placeholder(e));
      }
    });
    var text = (doc.body.textContent || "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

    var style = doc.createElement("style");
    style.textContent = ":where(a[data-link]){color:#0000ee;text-decoration:underline}:where(img){max-width:100%}";
    var policy = doc.createElement("meta");
    policy.setAttribute("http-equiv", "Content-Security-Policy");
    policy.setAttribute("content", POLICY);
    var viewport = doc.createElement("meta");
    viewport.setAttribute("name", "viewport");
    viewport.setAttribute("content", "width=device-width");
    doc.head.insertBefore(style, doc.head.firstChild);
    doc.head.insertBefore(viewport, style);
    doc.head.insertBefore(policy, viewport);
    return { html: "<!DOCTYPE html>" + doc.documentElement.outerHTML, text: text, blocked: blocked };
  }

  // A host may forbid nested frames outright. Then the words are shown instead
  // of rendering the email anywhere less isolated.
  document.addEventListener("securitypolicyviolation", function (event) {
    if (!/^(frame|child)-src/.test(event.effectiveDirective || event.violatedDirective)) return;
    $("email").hidden = true;
    $("sizes").hidden = true;
    $("plain").hidden = false;
    $("plain").textContent = "This app does not allow the email's design to be shown. Its text:\n\n" + plainText;
    resized();
  });

  // ---- controls ----

  function width(mobile) {
    $("stage").classList.toggle("mobile", mobile);
    $("desktop").setAttribute("aria-pressed", String(!mobile));
    $("mobile").setAttribute("aria-pressed", String(mobile));
  }
  $("desktop").addEventListener("click", function () { width(false); });
  $("mobile").addEventListener("click", function () { width(true); });
  $("full").addEventListener("click", function () {
    var mode = context.displayMode === "fullscreen" ? "inline" : "fullscreen";
    request("ui/request-display-mode", { mode: mode }, function (result) {
      if (result.mode) applyContext({ displayMode: result.mode });
    });
  });

  request("ui/initialize", {
    appInfo: { name: "plunk-campaign-preview", version: "1.0.0" },
    appCapabilities: { availableDisplayModes: MODES },
    protocolVersion: "2026-01-26"
  }, function (result) {
    post({ method: "ui/notifications/initialized", params: {} });
    applyContext(result.hostContext || {});
    if (window.ResizeObserver) new ResizeObserver(resized).observe(document.documentElement);
  });
})();
</script>
</body>
</html>
`;
