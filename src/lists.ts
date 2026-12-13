/**
 * List endpoints return every row in full, HTML body included, so twenty
 * templates can run to hundreds of kilobytes of markup the model then has to
 * read past. A list is for choosing an id; the get tool is for content. Drop
 * the body fields from each row and say how to read them.
 */
const HEAVY = ["body", "html", "text"];

export function withoutBodies(result: unknown, getTool: string): unknown {
  const strip = (row: unknown) => {
    if (!row || typeof row !== "object") return row;
    const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
    for (const key of HEAVY) delete copy[key];
    return copy;
  };
  const note = `Bodies are left out of lists; read one with ${getTool}.`;
  if (Array.isArray(result)) return { data: result.map(strip), note };
  if (result && typeof result === "object" && Array.isArray((result as any).data)) {
    return { ...(result as object), data: (result as any).data.map(strip), note };
  }
  return result;
}
