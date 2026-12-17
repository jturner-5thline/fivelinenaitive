import { defineTool } from "@lovable.dev/mcp-js";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { callerCompanyId } from "../channelPartners";

export default defineTool({
  name: "suggest_invoice_deal_links",
  title: "Suggest deals for unlinked invoices",
  description:
    "Runs the invoice matcher for the caller's workspace and stores, for each QuickBooks invoice that has not been reviewed, the best candidate deal and the reason: customer name vs the deal's company name and aliases; customer email or domain vs deal contacts and company domains; invoice date inside the deal's active period (first stage entry through closed, plus 18 months). It only writes suggestions: it never confirms a link, never touches confirmed or rejected links and never changes QuickBooks data. Safe to run again. Returns invoices_checked, suggestions_written, suggested_total, unmatched and already_reviewed. Takes no arguments.",
  inputSchema: {},
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async (_input, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    try {
      const companyId = await callerCompanyId(sb, ctx.getUserId());
      const { data, error } = await sb.rpc("suggest_invoice_deal_links", { p_company_id: companyId });
      if (error) return errorResult(error.message);
      return textResult(data, (data ?? {}) as Record<string, unknown>);
    } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
  },
});
