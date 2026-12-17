import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { callerCompanyId } from "../channelPartners";

export default defineTool({
  name: "set_invoice_deal_link",
  title: "Confirm or reject an invoice to deal link",
  description:
    "Reviews one QuickBooks invoice's link to a deal (identify the invoice by realm_id + qb_invoice_id from list_invoice_deal_links). action confirm links the invoice to deal_id, or to the suggested deal when deal_id is omitted; passing another deal_id is \"pick another deal\". action reject marks the invoice as not a deal. action reset removes the link so the invoice is unmatched again. One deal per invoice. Confirmed links count toward invoiced revenue for the deal and its referral source; each confirm or removal is written to the deal audit log with who and when. Only the link is stored: QuickBooks data is never changed. Requires user approval.",
  inputSchema: {
    realm_id: z.string().trim().min(1).max(40).describe("QuickBooks company (realm) id of the invoice."),
    qb_invoice_id: z.string().trim().min(1).max(40).describe("QuickBooks invoice id (qb_invoice_id)."),
    action: z.enum(["confirm", "reject", "reset"]),
    deal_id: z.string().uuid().optional().describe("Deal to confirm against (same workspace). Only with action confirm; defaults to the suggested deal."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ realm_id, qb_invoice_id, action, deal_id }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    if (deal_id && action !== "confirm") return errorResult("deal_id is only used with action confirm.");
    const sb = supabaseForUser(ctx);
    try {
      const companyId = await callerCompanyId(sb, ctx.getUserId());
      const { data, error } = await sb.rpc("set_invoice_deal_link", { p_company_id: companyId, p_realm_id: realm_id, p_qb_invoice_id: qb_invoice_id, p_action: action, p_deal_id: deal_id ?? null });
      if (error) return errorResult(error.message);
      return textResult(data, (data ?? {}) as Record<string, unknown>);
    } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
  },
});
