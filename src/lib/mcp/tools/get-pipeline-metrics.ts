import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { groupAggregate, isExcludedDealName, monthKey, sum } from "../insights";
import { dealTypeBreakdownKeys, dealTypeKeys, dealTypeMatchInput, loadWorkspaceDealTypes, parseStoredDealTypes } from "../dealTypeFilter";
import { NO_SOURCE, describeSourcedVia, parseSourcedVia, sourcedViaInput, sourcedViaMatchInput, sourcedViaOrExpression } from "../sourcedVia";

type Row = {
  id: string;
  company: string | null;
  value: number | null;
  total_fee: number | null;
  retainer_fee: number | null;
  milestone_fee: number | null;
  status: string | null;
  stage: string | null;
  deal_type: string | null;
  manager: string | null;
  deal_owner: string | null;
  on_hold: boolean | null;
  pipeline_id: string | null;
  sourced_via: string | null;
  created_at: string;
  updated_at: string;
  closing_date: string | null;
  dashboard_closing_date: string | null;
};

export default defineTool({
  name: "get_pipeline_metrics",
  title: "Get pipeline metrics (Insights)",
  description:
    "Compute the deal-pipeline metrics that power the Insights dashboards: total and average deal value, fee totals (total/retainer/milestone), deal counts, and breakdowns by stage, status, deal type (by_type: one row per individual workspace Deal Type plus \"(none)\", not per stored combination; with deal_type_match=\"any\" a deal tagged growth-capital and refinancing adds to both, with \"primary\" only its first type counts so rows add up to the total), manager, owner, pipeline, Sourced Via (lead source, e.g. Inbound) and month. Pass sourced_via (e.g. \"Inbound\") to restrict every figure to deals with that tag. Supports a timeframe window on created_at, updated_at, or closing date, plus optional pipeline/manager/status filters. Global test-deal exclusions (Test-Niki's Store, Example Deal, names starting with 'test ') are applied exactly as in the UI.",
  inputSchema: {
    date_field: z
      .enum(["created_at", "updated_at", "closing_date", "dashboard_closing_date"])
      .default("created_at")
      .describe("Which date column the timeframe window applies to."),
    from: z.string().trim().max(40).optional().describe("ISO date/timestamp lower bound (inclusive)."),
    to: z.string().trim().max(40).optional().describe("ISO date/timestamp upper bound (exclusive)."),
    pipeline_id: z.string().uuid().optional(),
    manager: z.string().trim().max(120).optional(),
    status: z.string().trim().max(60).optional(),
    stage: z.string().trim().max(100).optional(),
    sourced_via: sourcedViaInput,
    sourced_via_match: sourcedViaMatchInput,
    deal_type_match: dealTypeMatchInput,
    include_deals: z.boolean().default(false).describe("Also return the underlying deal rows used in the aggregation."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ date_field, from, to, pipeline_id, manager, status, stage, sourced_via, sourced_via_match, deal_type_match, include_deals }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const { filter: sourceFilter, error: sourceError } = parseSourcedVia(sourced_via, sourced_via_match);
    if (sourceError) return errorResult(sourceError);
    const sb = supabaseForUser(ctx);

    const select =
      "id, company, value, total_fee, retainer_fee, milestone_fee, status, stage, deal_type, manager, deal_owner, on_hold, pipeline_id, sourced_via, created_at, updated_at, closing_date, dashboard_closing_date";

    const rows: Row[] = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      let q = sb.from("deals").select(select).order("created_at", { ascending: false }).range(offset, offset + pageSize - 1);
      if (from) q = q.gte(date_field, from);
      if (to) q = q.lt(date_field, to);
      if (pipeline_id) q = q.eq("pipeline_id", pipeline_id);
      if (manager) q = q.eq("manager", manager);
      if (status) q = q.eq("status", status);
      if (stage) q = q.eq("stage", stage);
      if (sourceFilter) q = q.or(sourcedViaOrExpression(sourceFilter));
      const { data, error } = await q;
      if (error) return errorResult(error.message);
      const page = (data ?? []) as unknown as Row[];
      rows.push(...page);
      if (page.length < pageSize) break;
    }

    const deals = rows.filter((r) => !isExcludedDealName(r.company));
    const value = (r: Row) => Number(r.value) || 0;

    const summary = {
      deal_count: deals.length,
      total_value: sum(deals.map(value)),
      avg_deal_size: deals.length ? sum(deals.map(value)) / deals.length : 0,
      total_fees: sum(deals.map((d) => d.total_fee)),
      retainer_fees: sum(deals.map((d) => d.retainer_fee)),
      milestone_fees: sum(deals.map((d) => d.milestone_fee)),
      on_hold_count: deals.filter((d) => d.on_hold).length,
    };

    // Pipeline names + stage labels so stage ids (reused across pipelines with
    // different meanings) can be disambiguated.
    const { data: pipelineRows } = await sb
      .from("deal_pipelines")
      .select("id, name, is_default, stages");
    type PipeRow = { id: string; name?: string | null; is_default?: boolean | null; stages?: Array<{ id?: string; label?: string }> };
    const pipeMap = new Map<string, PipeRow>(((pipelineRows ?? []) as unknown as PipeRow[]).map((p) => [p.id, p]));
    const labelFor = (pid: string | null, stageId: string) => {
      const stages = (pid && pipeMap.get(pid)?.stages) || [];
      const match = Array.isArray(stages) ? stages.find((s) => s?.id === stageId) : undefined;
      return match?.label ?? stageId;
    };

    // One row per individual workspace Deal Type (plus "(none)"), not per stored combination string.
    let dealTypes;
    try { dealTypes = await loadWorkspaceDealTypes(sb, ctx.getUserId()); } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
    const byType = dealTypeBreakdownKeys(dealTypes).map((k) => ({ key: k.key, label: k.label, count: 0, total_value: 0 }));
    for (const d of deals) {
      for (const key of dealTypeKeys(parseStoredDealTypes(d.deal_type, dealTypes), deal_type_match)) {
        const entry = byType.find((e) => e.key === key);
        if (entry) { entry.count += 1; entry.total_value += value(d); }
      }
    }

    const byPipeline = groupAggregate(deals, (d) => d.pipeline_id ?? "none", value).map((entry) => {
      const pid = entry.key === "none" ? null : entry.key;
      const subset = deals.filter((d) => (d.pipeline_id ?? "none") === entry.key);
      return {
        pipeline_id: pid,
        pipeline_name: pid ? pipeMap.get(pid)?.name ?? null : "Unassigned (no pipeline)",
        is_default: pid ? pipeMap.get(pid)?.is_default ?? false : false,
        count: entry.count,
        total_value: entry.total_value,
        by_stage: groupAggregate(subset, (d) => d.stage ?? "unknown", value).map((s) => ({
          stage_id: s.key,
          stage_label: labelFor(pid, s.key),
          count: s.count,
          total_value: s.total_value,
        })),
      };
    });

    const payload = {
      timeframe: { date_field, from: from ?? null, to: to ?? null },
      filters: { pipeline_id: pipeline_id ?? null, manager: manager ?? null, status: status ?? null, stage: stage ?? null, sourced_via: sourceFilter ? describeSourcedVia(sourceFilter) : null },
      summary,
      by_stage: groupAggregate(deals, (d) => d.stage ?? "unknown", value),
      by_pipeline_stage: byPipeline,
      by_status: groupAggregate(deals, (d) => d.status ?? "unknown", value),
      by_sourced_via: groupAggregate(deals, (d) => (d.sourced_via ?? "").trim() || NO_SOURCE, value),
      by_type: byType,
      deal_type_match,
      by_manager: groupAggregate(deals, (d) => d.manager ?? "unassigned", value),
      by_owner: groupAggregate(deals, (d) => d.deal_owner ?? "unassigned", value),
      by_pipeline: byPipeline.map((p) => ({
        key: p.pipeline_id ?? "none",
        pipeline_name: p.pipeline_name,
        count: p.count,
        total_value: p.total_value,
      })),
      by_month: groupAggregate(deals, (d) => monthKey(d[date_field] as string) ?? "unknown", value).sort((a, b) =>
        a.key.localeCompare(b.key),
      ),
      excluded_test_deals: rows.length - deals.length,
      ...(include_deals ? { deals } : {}),
    };

    return textResult(payload, payload as unknown as Record<string, unknown>);
  },
});
