import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { callerCompanyId } from "../channelPartners";
import { METRIC_HELP, SORT_KEYS, fetchReferralPartnerReport, filterSources, sortSources, totalsRow } from "../../dashboardTiles/referralPartnerReport";

export default defineTool({
  name: "get_referral_partner_report",
  title: "Get the Referrals & Partners report",
  description:
    "Read-only. The Sales & BD \"Referrals & Partners\" numbers, computed by the same backend routine as the dashboard tab. firm_view: one row per calendar year from Dec 2022 with referral, channel_partner and combined columns of deals_added, qualified (reached Proposal Issued or later per Partner Rules), signed (reached Final Credit Items or later) and invoiced_revenue (confirmed invoice links, invoiced not paid). sources: one row per referrer (Referral Sources pipeline contact) or channel partner firm with type, tier_or_stage, deals_added, qualified, signed, invoiced_revenue, qualified_pipeline (deal value of open qualified deals), last_touch_at, bd_hours (meetings and recordings with the source, split evenly when several sources attended, internal-only meetings excluded), revenue_per_bd_hour and pipeline_per_bd_hour (null = no meetings in the period). period_months 12 (default) or 24 is the trailing window for the source table (deal dates, invoice dates and meeting dates); firm_view is not affected by it. Referral-credited deal = Counted as referral Yes, or Auto with Sourced Via Referral / Channel Partner; internal (staff) referrers are excluded. totals covers the returned rows. definitions explains each metric.",
  inputSchema: {
    period_months: z.union([z.literal(12), z.literal(24)]).default(12).describe("Trailing window for the per-source table: 12 (default) or 24 months."),
    type: z.enum(["all", "referral", "channel_partner"]).default("all").describe("Only referrers or only channel partner firms."),
    tier_or_stage: z.array(z.string().trim().min(1).max(40)).max(10).optional().describe('Only these tiers / stages, e.g. ["Tier 1","Engaged"]; "(none)" = sources without one. Case-insensitive.'),
    sort_by: z.enum(SORT_KEYS as unknown as [string, ...string[]]).default("invoiced_revenue"),
    sort_dir: z.enum(["asc", "desc"]).default("desc"),
    include_firm_view: z.boolean().default(true),
    only_active: z.boolean().default(false).describe("True drops sources with no deals, revenue, pipeline or BD hours in the period."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ period_months, type, tier_or_stage, sort_by, sort_dir, include_firm_view, only_active }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    try {
      const companyId = await callerCompanyId(sb, ctx.getUserId());
      const report = await fetchReferralPartnerReport(sb, companyId, period_months, ctx.getUserId());
      let rows = filterSources(report.sources, { type, tierOrStage: tier_or_stage ?? null });
      if (only_active) rows = rows.filter((r) => r.deals_added || r.qualified || r.signed || r.invoiced_revenue || r.qualified_pipeline || r.bd_hours);
      rows = sortSources(rows, sort_by as (typeof SORT_KEYS)[number], sort_dir);
      const payload = {
        period_months,
        window: report.window,
        generated_at: report.generated_at,
        filters: { type, tier_or_stage: tier_or_stage ?? null, only_active },
        ...(include_firm_view ? { firm_view_since: report.history_start, firm_view: report.firm_view.map((y) => ({ ...y })) } : {}),
        source_count: rows.length,
        totals: { ...totalsRow(rows) },
        sources: rows.map((r) => ({ ...r })),
        qualified_stages: report.qualified_stages,
        signed_stages: report.signed_stages,
        tiers_available: report.tiers_available,
        coverage: report.coverage,
        definitions: { ...METRIC_HELP },
      };
      return textResult(payload, payload as unknown as Record<string, unknown>);
    } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
  },
});
