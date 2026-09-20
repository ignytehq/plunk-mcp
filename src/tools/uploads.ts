import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

const UploadImage = z.object({
  filename: z.string(),
  contentType: z.string().describe("MIME type, e.g. 'image/png'"),
  content: z.string().describe("Base64-encoded image bytes."),
}).passthrough();

export const uploadTools: ToolDef[] = [
  {
    name: "plunk_upload_image",
    title: "Upload image",
    description: describe({
      purpose:
        "Upload an image to Plunk's storage and get back a URL usable in template and campaign HTML.",
      notFor:
        "File attachments on an email — those go inline as base64 in plunk_send_transactional's attachments field.",
      returns:
        "The hosted URL of the uploaded image.",
      useWhen:
        "A template or campaign body needs an image that is not already hosted somewhere public.",
    }),
    schema: UploadImage,
    handler: (args, plunk) => plunk.post("/uploads/image", args),
  },
];
