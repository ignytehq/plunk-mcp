import { z } from "zod";
import type { ToolDef } from "../types.js";
import { describe } from "../describe.js";
import { enc } from "../types.js";

const Create = z.object({
  domain: z.string().describe("Bare domain name, e.g. 'mail.example.com'."),
  projectId: z
    .guid()
    .optional()
    .describe("Only needed for a project with no contacts, templates, segments or campaigns yet, whose id cannot be read from the API. It is in the dashboard URL."),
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
    }),
    schema: z.object({}),
    // Plunk ignores the path segment and uses the key's own project.
    handler: (_args, plunk) => plunk.get("/domains/project/current"),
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
    // Plunk adds the domain to the key's own project, but its body schema still
    // requires a well-formed projectId, so send the real one.
    handler: async ({ domain, projectId }, plunk) => {
      const id = projectId ?? (await plunk.projectId());
      if (!id) {
        throw new Error(
          "Could not read this project's id from the API because it has no records yet. Pass projectId, from the dashboard URL.",
        );
      }
      return plunk.post("/domains", { projectId: id, domain });
    },
  },
  {
    name: "plunk_get_domain_authentication",
    title: "Domain authentication",
    description: describe({
      purpose: "Report DKIM, custom MAIL FROM and DMARC status for each of the project's sending domains.",
      notFor:
        "Re-running DNS verification (plunk_verify_domain) or bounce and complaint rates (plunk_get_deliverability).",
      returns: "Per-domain authentication status, keyed by domain id.",
      useWhen: "Mail lands in spam, or before a large send, to confirm the sending domain is fully authenticated.",
    }),
    schema: z.object({}),
    handler: (_args, plunk) => plunk.get("/domains/project/current/authentication"),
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
