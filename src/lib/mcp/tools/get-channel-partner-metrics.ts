import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult, withStageLabels } from "../supabase";
import { callerCompanyId } from "../channelPartners";
import { computeChannelPartnerMetrics, partnerMetricWindows } from "../../channelPartnerMetrics";

export default defineTool({
  name: "get_channel_partner_metrics",
  title: "Get channel partner trend metrics",
  description:
    "Read-only. Channel Partner trends for the trailing 3 months ending on as_of and the prior 3 months: partners that were in Trial at any point in the window, partners that were in Engaged at any point in the window (both from the stage history), and deals created in the window with a channel partner linked (channel_partner_id set; test and sample deals excluded). Partners removed from the pipeline no longer have history and are not counted.",
  inputSchema: { as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional().describe("As-of date; default today (UTC).") },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ as_of }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    try {
      const asOf = as_of ?? new Date().toISOString().slice(0, 10);
      const windows = partnerMetricWindows(asOf);
      const companyId = await callerCompanyId(sb, ctx.getUserId());
      const [histRes, dealsRes, partnersRes] = await Promise.all([
        sb.from("channel_partner_history").select("channel_partner_id, event_type, from_stage, to_stage, occurred_at").eq("company_id", companyId).lt("occurred_at", windows.trailing.end).order("occurred_at", { ascending: true }).limit(10000),
        sb.from("deals").select("id, company, stage, pipeline_id, value, sourced_via, created_at, channel_partner_id").not("channel_partner_id", "is", null).gte("created_at", windows.prior.start).lt("created_at", windows.trailing.end).order("created_at", { ascending: false }).limit(2000),
        sb.from("channel_partners").select("id, stage, crm_companies(name)").eq("company_id", companyId),
      ]);
      for (const r of [histRes, dealsRes, partnersRes]) if (r.error) return errorResult(r.error.message);
      const names = new Map(((partnersRes.data ?? []) as unknown as Array<{ id: string; stage: string; crm_companies: { name: string } | null }>).map((p) => [p.id, { company_name: p.crm_companies?.name ?? null, current_stage: p.stage }]));
      const deals = await withStageLabels(sb, (dealsRes.data ?? []) as Array<{ id: string; company: string | null; stage: string | null; pipeline_id: string | null; value: number | null; sourced_via: string | null; created_at: string; channel_partner_id: string | null }>);
      const metrics = computeChannelPartnerMetrics(asOf, (histRes.data ?? []) as Array<{ channel_partner_id: string; event_type: string; from_stage: string | null; to_stage: string | null; occurred_at: string }>, deals);
      const named = (ids: string[]) => ids.map((id) => ({ partner_id: id, ...(names.get(id) ?? { company_name: null, current_stage: null }) }));
      const shape = (w: typeof metrics.trailing_3_months) => ({
        window_start: w.window_start, window_end_exclusive: w.window_end_exclusive,
        partners_in_trial: w.partners_in_trial, trial_partners: named(w.trial_partner_ids),
        partners_in_engaged: w.partners_in_engaged, engaged_partners: named(w.engaged_partner_ids),
        deals_created_with_partner: w.deals_created_with_partner,
        deals: w.deals.map((d) => ({ ...d, partner_name: d.channel_partner_id ? names.get(d.channel_partner_id)?.company_name ?? null : null })),
      });
      const payload = { as_of: metrics.as_of, trailing_3_months: shape(metrics.trailing_3_months), prior_3_months: shape(metrics.prior_3_months) };
      return textResult(payload, { as_of: metrics.as_of });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
