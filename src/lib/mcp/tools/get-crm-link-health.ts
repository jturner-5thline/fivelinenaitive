import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";

type Section = { total: number; rows: unknown[] };

export default defineTool({
  name: "get_crm_link_health",
  title: "Get CRM link health",
  description: "Read-only data-health check of how contacts, companies, channel partners and deals are linked in your workspace. Returns six lists, each with total and rows (ids and names): channel_partners_missing_primary_contact (no contact marked primary, with contact_count and no_contacts), channel_partner_deals_incomplete (Sourced Via = Channel Partner with no channel_partner_id or no referred_by_contact_id; flags say which), deals_without_company (no crm_company_id), contacts_unlinked_with_domain_match (no company, but the email domain matches one or more companies) deals_missing_referring_company (intro contact set but referring company empty, including the contact and its company ids/names) and companies_sharing_domain (duplicate candidates with the same normalized domain; see merge_companies). limit caps the rows per list (default 200, max 1000); totals always count everything. Changes nothing.",
  inputSchema: { limit: z.number().int().min(1).max(1000).optional().describe("Rows per list. Default 200.") },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ limit }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("crm_link_health", { p_limit: limit ?? 200 });
    if (error) return errorResult(error.message);
    const report = (data ?? {}) as Record<string, unknown>;
    const summary: Record<string, number> = {};
    for (const [key, value] of Object.entries(report)) {
      const section = value as Section | null;
      if (section && typeof section === "object" && typeof section.total === "number") summary[key] = section.total;
    }
    return textResult({ summary, ...report }, { summary });
  },
});
