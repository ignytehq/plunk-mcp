import { z } from "zod";
import type { ToolDef } from "../types.js";
import { enc } from "../types.js";

const ProjectId = z.object({
  projectId: z.string().uuid().describe("Plunk project UUID. Find it in the dashboard URL or under project settings."),
});

const Create = z.object({
  projectId: z.string().uuid(),
  domain: z.string().describe("Bare domain name, e.g. 'mail.example.com'."),
});

const Id = z.object({ id: z.string().describe("Domain UUID") });

export const domainTools: ToolDef[] = [
  {
    name: "plunk_list_domains",
    description: "List sending domains for a project. Requires the project UUID (not derivable from the API key alone).",
    schema: ProjectId,
    handler: ({ projectId }, plunk) => plunk.get(`/domains/project/${enc(projectId)}`),
  },
  {
    name: "plunk_add_domain",
    description: "Add a sending domain. Returns DKIM/SPF records to configure in DNS.",
    schema: Create,
    handler: (args, plunk) => plunk.post("/domains", args),
  },
  {
    name: "plunk_verify_domain",
    description: "Trigger DNS verification for a domain.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/domains/${enc(id)}/verify`),
  },
  {
    name: "plunk_delete_domain",
    description: "Remove a sending domain.",
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/domains/${enc(id)}`),
  },
];
