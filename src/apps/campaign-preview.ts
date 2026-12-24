import { z } from "zod";
import { CAMPAIGN_PREVIEW_HTML } from "./campaign-preview-view.js";

/**
 * The campaign preview: an MCP Apps view (extension `io.modelcontextprotocol/ui`)
 * that shows what plunk_get_campaign fetched as a rendered email. It only
 * displays. It calls no tools, so approving a send still happens only in the
 * confirmation prompt (see server.ts and confirmations.ts).
 */
export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const UI_MIME_TYPE = "text/html;profile=mcp-app";

export const PREVIEW_TOOL = "plunk_get_campaign";
export const PREVIEW_URI = "ui://plunk-mcp/campaign-preview.html";

export const previewResource = {
  title: "Campaign preview",
  description: "Shows a campaign's email as it is written, with its subject, sender, status and recipient count.",
  mimeType: UI_MIME_TYPE,
};

/**
 * No outside address may be reached, which is what keeps remote images, and so
 * open tracking, from loading. Empty lists are the default; stated so that a
 * host's reviewer sees it was meant.
 */
export const previewResourceMeta = {
  ui: {
    csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] },
    prefersBorder: true,
    availableDisplayModes: ["inline", "fullscreen"],
  },
};

export const readPreview = (uri: URL) => ({
  contents: [{ uri: uri.href, mimeType: UI_MIME_TYPE, text: CAMPAIGN_PREVIEW_HTML, _meta: previewResourceMeta }],
});

/** `model` only: the view has no business calling tools, not even this one. */
export const previewToolMeta = { ui: { resourceUri: PREVIEW_URI, visibility: ["model"] } };

/** What the view needs. Everything Plunk may leave out is nullable, so an odd record still previews. */
export const CampaignPreview = z.object({
  id: z.string(),
  project: z.string().nullable().describe("Which Plunk project, when several are connected."),
  name: z.string(),
  subject: z.string(),
  from: z.string(),
  fromName: z.string().nullable(),
  replyTo: z.string().nullable(),
  status: z.string(),
  type: z.string().nullable(),
  audienceType: z.string().nullable(),
  segmentName: z.string().nullable(),
  totalRecipients: z.number().nullable(),
  scheduledFor: z.string().nullable(),
  sentAt: z.string().nullable(),
  body: z.string().describe("The email's HTML as stored. Untrusted: render it isolated, scripts off."),
});
export type CampaignPreview = z.infer<typeof CampaignPreview>;

export const previewOutputSchema = z.toJSONSchema(CampaignPreview) as Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

/** The preview's data from Plunk's answer, which wraps the campaign as `{success, data}`. Always fits the schema. */
export function campaignPreview(response: unknown, id: string, project: string | null = null): CampaignPreview {
  const r = response as any;
  const c = (r?.success !== undefined ? r.data : r) ?? {};
  return {
    id: str(c.id) ?? id,
    project,
    name: str(c.name) ?? id,
    subject: str(c.subject) ?? "",
    from: str(c.from) ?? "",
    fromName: str(c.fromName),
    replyTo: str(c.replyTo),
    status: str(c.status) ?? "",
    type: str(c.type),
    audienceType: str(c.audienceType),
    segmentName: str(c.segment?.name),
    totalRecipients: typeof c.totalRecipients === "number" ? c.totalRecipients : null,
    scheduledFor: str(c.scheduledFor),
    sentAt: str(c.sentAt),
    body: str(c.body) ?? "",
  };
}

/** Whether declared client capabilities include showing this kind of view. */
export function supportsViews(capabilities: unknown): boolean {
  const mimeTypes = (capabilities as any)?.extensions?.[UI_EXTENSION]?.mimeTypes;
  return Array.isArray(mimeTypes) && mimeTypes.includes(UI_MIME_TYPE);
}
