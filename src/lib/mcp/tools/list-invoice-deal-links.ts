import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { callerCompanyId } from "../channelPartners";

export default defineTool({
  name: "list_invoice_deal_links",
  title: "List invoice to deal links",
  description:
    "Read-only. Lists the workspace's QuickBooks invoices with their link to a deal: link_status is unmatched (no candidate yet), suggested (the matcher's best candidate, never confirmed automatically), confirmed or rejected (\"not a deal\"). Each row has realm_id, qb_invoice_id, doc_number, customer_name, customer_company, customer_email, txn_date, total_amt (invoiced amount), balance, invoice_status, deal_id, deal_name, suggested_deal_id, match_reason, match_score, confirmed_by and confirmed_at. counts gives invoices and invoiced amount per link_status over the whole workspace. Revenue per deal or referral source = the sum of total_amt over confirmed links. QuickBooks data is never changed; only links are stored. Run suggest_invoice_deal_links first to refresh suggestions.",
  inputSchema: {
    status: z.enum(["unmatched", "suggested", "confirmed", "rejected"]).optional().describe("Only invoices in this link state. Omit for all."),
    search: z.string().trim().min(1).max(200).optional().describe("Substring match on customer name, customer company, invoice number or linked deal name."),
    limit: z.number().int().min(1).max(500).default(100),
    offset: z.number().int().min(0).default(0),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ status, search, limit, offset }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    try {
      const companyId = await callerCompanyId(sb, ctx.getUserId());
      const { data, error } = await sb.rpc("list_invoice_deal_links", { p_company_id: companyId, p_status: status ?? null, p_search: search ?? null, p_limit: limit, p_offset: offset });
      if (error) return errorResult(error.message);
      const res = (data ?? {}) as { counts?: Record<string, unknown>; total_count?: number; rows?: Array<Record<string, unknown>> };
      const rows = res.rows ?? [];
      const total = res.total_count ?? rows.length;
      const next = offset + rows.length;
      const payload = { counts: res.counts ?? {}, total_count: total, returned: rows.length, offset, next_offset: next < total ? next : null, has_more: next < total, invoices: rows };
      return textResult(payload, payload as unknown as Record<string, unknown>);
    } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
  },
});
