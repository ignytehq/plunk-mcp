/**
 * Builds a tool description in the shape every tool in this server uses.
 *
 * With 88 tools the failure mode is not a model that cannot use a tool — it is
 * a model that picks the wrong one of four that sound alike. So `notFor` is the
 * load-bearing field: it names the sibling that the caller probably wanted
 * instead, and it is required wherever a tool has a plausible neighbour.
 */
export function describe(parts: {
  /** What the tool does, in one or two sentences. */
  purpose: string;
  /** The sibling tool a caller might reach for by mistake, and which to use instead. */
  notFor?: string;
  /** The shape of a successful response. */
  returns?: string;
  /** The situation that should make a caller reach for this. */
  useWhen?: string;
  /** Version gates, limits, or gotchas worth knowing before calling. */
  note?: string;
}): string {
  const lines = [`**Purpose:** ${parts.purpose}`];
  const section = (label: string, body?: string) => {
    if (body) lines.push("", `**${label}:** ${body}`);
  };
  section("Not for", parts.notFor);
  section("Returns", parts.returns);
  section("Use when", parts.useWhen);
  section("Note", parts.note);
  return lines.join("\n");
}
