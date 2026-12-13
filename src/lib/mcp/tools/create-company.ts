import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { findOrCreateCompany } from "../../crm/companyReuse";

export default defineTool({
  name: "create_company",
  title: "Create company",
  description: "Create a CRM company record, or reuse the existing one. Before creating, looks in your workspace for a company with the same domain (main or additional domains), then the same name (ignoring case, punctuation and suffixes such as Inc/LLC/Group). When one is found it is returned unchanged with reused_existing: true and matched_on (domain or name); a company is only created when nothing matches (reused_existing: false).",
  inputSchema: {
    name: z.string().trim().min(1).max(300),
    domain: z.string().trim().max(300).optional(),
    website_url: z.string().trim().max(500).optional(),
    industry: z.string().trim().max(200).optional(),
    hq_city: z.string().trim().max(200).optional(),
    hq_state: z.string().trim().max(200).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);
    try {
      const { company, reused_existing, matched_on } = await findOrCreateCompany(sb, input, { userId: ctx.getUserId(), select: "id, name, domain, additional_domains, website_url, hq_city, hq_state" });
      return textResult({ ...company, reused_existing, ...(matched_on ? { matched_on } : {}) }, { company_id: company.id, reused_existing });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
