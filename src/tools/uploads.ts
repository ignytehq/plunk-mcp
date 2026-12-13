import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";

const UploadImage = z.object({
  filename: z.string().describe("File name with extension, e.g. 'header.png'."),
  contentType: z
    .enum(["image/png", "image/jpeg", "image/gif", "image/webp"])
    .describe("The image's MIME type. Plunk checks it against the file's own bytes."),
  content: z.string().describe("Base64-encoded image bytes, at most 10 MB once decoded."),
});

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
    handler: ({ filename, contentType, content }, plunk) => {
      const bytes = Buffer.from(content.replace(/^data:[^;]+;base64,/, ""), "base64");
      if (bytes.length === 0) {
        throw new Error("`content` decoded to nothing. Pass the image as base64.");
      }
      return plunk.upload("/uploads/image", "image", bytes, filename, contentType);
    },
  },
];
