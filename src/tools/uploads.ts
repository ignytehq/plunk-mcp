import { z } from "zod";
import type { ToolDef } from "../types.js";

const UploadImage = z.object({
  filename: z.string(),
  contentType: z.string().describe("MIME type, e.g. 'image/png'"),
  content: z.string().describe("Base64-encoded image bytes."),
}).passthrough();

export const uploadTools: ToolDef[] = [
  {
    name: "plunk_upload_image",
    description: "Upload an image (e.g. for use in templates or campaigns). Pass the file as base64. Note: the underlying endpoint is multipart; this tool sends a JSON shim — if your Plunk version requires multipart, use the dashboard upload flow.",
    schema: UploadImage,
    handler: (args, plunk) => plunk.post("/uploads/image", args),
  },
];
