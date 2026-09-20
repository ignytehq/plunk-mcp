import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";

const ProjectId = z.object({
  projectId: z.guid().describe("Plunk project UUID. Find it in the dashboard URL or under project settings."),
});

const Create = z.object({
  projectId: z.guid(),
  domain: z.string().describe("Bare domain name, e.g. 'mail.example.com'."),
});

const Id = z.object({ id: z.string().describe("Domain UUID") });

export const domainTools: ToolDef[] = [
  {
    name: "plunk_list_domains",
    title: "List sending domains",
    description: describe({
      purpose:
        "List the project's sending domains and whether each is verified.",
      notFor:
        "Checking whether one address is deliverable, which is plunk_verify_email.",
      returns:
        "Domains with their verification status and DNS records.",
      useWhen:
        "Before sending, to confirm the from address sits on a verified domain.",
      note:
        "Requires the project UUID, which is not derivable from the API key. It is in the dashboard URL.",
    }),
    schema: ProjectId,
    handler: ({ projectId }, plunk) => plunk.get(`/domains/project/${enc(projectId)}`),
  },
  {
    name: "plunk_add_domain",
    title: "Add sending domain",
    description: describe({
      purpose:
        "Register a new sending domain and get the DKIM and SPF records to place in DNS.",
      notFor:
        "Re-checking a domain already added — that is plunk_verify_domain.",
      returns:
        "The created domain with the DNS records that must be configured.",
      useWhen:
        "Setting up a new from address on a domain Plunk does not yet know about.",
      note:
        "Adding a domain via an API key skips the admin-role check the dashboard applies, so this grants authority a non-admin project member does not have.",
    }),
    schema: Create,
    handler: (args, plunk) => plunk.post("/domains", args),
  },
  {
    name: "plunk_verify_domain",
    title: "Verify domain DNS",
    description: describe({
      purpose:
        "Re-check a domain's DNS records and report whether verification now passes.",
      notFor:
        "Adding the domain in the first place (plunk_add_domain) or validating a single address (plunk_verify_email).",
      returns:
        "Current verification status per record.",
      useWhen:
        "DNS records were just published and you want to know whether they have propagated.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.get(`/domains/${enc(id)}/verify`),
  },
  {
    name: "plunk_delete_domain",
    title: "Delete sending domain",
    description: describe({
      purpose:
        "Remove a sending domain from the project.",
      notFor:
        "Temporarily pausing sending. There is no undo short of re-adding the domain and verifying DNS again.",
      returns:
        "Confirmation of removal.",
      useWhen:
        "A domain is genuinely retired. Nothing can be sent from it afterwards.",
      note:
        "Asks for confirmation before running. Like plunk_add_domain, this skips the admin-role check when called with an API key.",
    }),
    schema: Id,
    handler: ({ id }, plunk) => plunk.delete(`/domains/${enc(id)}`),
  },
];
