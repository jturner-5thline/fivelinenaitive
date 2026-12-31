import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { DEBT_SERVICE_KEY, DEBT_SERVICE_OVERRIDE_KEY, readAllPlanRows } from "@/lib/planScenario";
import { debtMetricKey, debtServiceByMonth, financialsCellLabel } from "@/components/metrics/dashboards/plans/debtSchedule";
import { brandMetricKey, brandRowFor, isBrandMetricKey, periodBounds, periodCadence, type Cadence } from "@/components/metrics/dashboards/plans/brandAwarenessPlan";

const COLUMNS = "id, metric_key, metric_label, period_month, target_value, notes, updated_at";

export default defineTool({
  name: "get_metric_targets",
  title: "Get Insights plan targets and manual metric inputs",
  description:
    "Return the Operating Master Plan targets (the default plan every dashboard compares against; read Operating or Reach with get_master_plan) (insights_metric_targets: metric key/label, month, target value, notes) and the manually entered metric values (metric_manual_inputs) that the Insights 'Performance to Plan' and 'Variance' widgets compare actuals against. Filter by metric_key and/or a month range (YYYY-MM). Brand Awareness targets (plan:brand-awareness:<row-key>, a single plan) carry their row's cadence, use periods YYYY-MM, YYYY-Qn, YYYY-Hn or YYYY, and a month range includes every period that overlaps it; brand_awareness_rows lists each row's cadence, format and rollup. Values left in periods that no longer match a row's cadence are kept but not returned. Debt Service (plan:financials:firm:debt-service) is returned as the displayed Operating value per month, with source (override, calculated from the Debt Schedule, or saved), calculated_value and override_value. Debt Schedule cells (plan:financials:debt-schedule:<row-key>) are returned only when asked for by metric_key; read the whole schedule with get_master_plan.",
  inputSchema: {
    metric_key: z.string().trim().max(120).optional(),
    month_from: z.string().trim().max(7).optional().describe("Inclusive lower bound, format YYYY-MM."),
    month_to: z.string().trim().max(7).optional().describe("Inclusive upper bound, format YYYY-MM."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ metric_key, month_from, month_to }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);

    let targets = sb
      .from("insights_metric_targets")
      .select(COLUMNS)
      .eq("scenario", "operating")
      // Brand Awareness is read below: its half-year and year periods need overlap filtering.
      .not("metric_key", "like", brandMetricKey("%"))
      // Debt Service is added below as its displayed value, never as stored rows.
      .not("metric_key", "eq", DEBT_SERVICE_KEY)
      .order("period_month", { ascending: true })
      .limit(1000);
    let manual = sb
      .from("metric_manual_inputs")
      .select("id, metric_key, month_key, value, updated_at")
      .order("month_key", { ascending: true })
      .limit(1000);

    // The unfiltered list stays as it was: Debt Schedule cells and overrides do not take up its rows.
    if (!metric_key) targets = targets.not("metric_key", "like", debtMetricKey("%")).not("metric_key", "eq", DEBT_SERVICE_OVERRIDE_KEY);
    if (metric_key) {
      targets = targets.eq("metric_key", metric_key);
      manual = manual.eq("metric_key", metric_key);
    }
    if (month_from) {
      targets = targets.gte("period_month", month_from);
      manual = manual.gte("month_key", month_from);
    }
    if (month_to) {
      targets = targets.lte("period_month", month_to);
      manual = manual.lte("month_key", month_to);
    }

    const [{ data: targetRows, error: targetError }, { data: manualRows, error: manualError }] = await Promise.all([
      targets,
      manual,
    ]);
    if (targetError) return errorResult(targetError.message);
    if (manualError) return errorResult(manualError.message);

    let brandTargets: Array<Record<string, unknown>> = [];
    let brandRows: Array<Record<string, unknown>> = [];
    if (!metric_key || isBrandMetricKey(metric_key)) {
      try {
        const { data: settings, error: settingsError } = await sb.from("master_plan_row_settings").select("metric_key, cadence");
        if (settingsError) throw new Error(settingsError.message);
        const cadences = new Map<string, Cadence>((settings ?? []).map((s) => [s.metric_key, s.cadence as Cadence]));
        brandRows = [...cadences].flatMap(([key, cadence]) => {
          const row = brandRowFor(key);
          return row && (!metric_key || key === metric_key) ? [{ metric_key: key, label: row.label, format: row.format, rollup: row.rollup, cadence }] : [];
        });
        if (cadences.size) {
          const saved = await readAllPlanRows<{ metric_key: string; period_month: string }>((from, to) => {
            let query = sb.from("insights_metric_targets").select(COLUMNS).eq("scenario", "operating").like("metric_key", brandMetricKey("%"));
            if (metric_key) query = query.eq("metric_key", metric_key);
            return query.order("period_month").order("id").range(from, to);
          });
          brandTargets = saved.flatMap((t) => {
            const cadence = cadences.get(t.metric_key);
            const bounds = periodBounds(t.period_month);
            if (!cadence || !bounds || periodCadence(t.period_month) !== cadence) return [];
            if ((month_from && bounds[1] < month_from) || (month_to && bounds[0] > month_to)) return [];
            return [{ ...t, cadence }];
          });
        }
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : (e as { message?: string }).message ?? "Brand Awareness read failed");
      }
    }

    const debtServiceTargets: Array<Record<string, unknown>> = [];
    if (!metric_key || metric_key === DEBT_SERVICE_KEY) {
      try {
        type Row = { id: string; company_id: string; metric_key: string; period_month: string | null; target_value: number | null; notes: string | null; updated_at: string | null };
        const rows = await readAllPlanRows<Row>((from, to) =>
          sb.from("insights_metric_targets").select(`company_id, ${COLUMNS}`).eq("scenario", "operating").like("metric_key", "plan:financials:%").order("period_month").order("id").range(from, to));
        for (const companyId of new Set(rows.map((r) => r.company_id))) {
          const own = rows.filter((r) => r.company_id === companyId);
          for (const [month, cell] of debtServiceByMonth(own)) {
            if ((month_from && month < month_from) || (month_to && month > month_to)) continue;
            const key = cell.source === "override" ? DEBT_SERVICE_OVERRIDE_KEY : DEBT_SERVICE_KEY;
            const origin = cell.source === "calculated" ? undefined : own.find((r) => r.metric_key === key && r.period_month === month);
            debtServiceTargets.push({ id: origin?.id ?? null, metric_key: DEBT_SERVICE_KEY, metric_label: financialsCellLabel("firm", "debt-service"), period_month: month, target_value: cell.value, notes: origin?.notes ?? null, updated_at: origin?.updated_at ?? null, source: cell.source, calculated_value: cell.calculated, override_value: cell.override });
          }
        }
      } catch (e) {
        return errorResult(e instanceof Error ? e.message : (e as { message?: string }).message ?? "Debt Service read failed");
      }
    }

    const payload = { targets: [...(targetRows ?? []), ...brandTargets, ...debtServiceTargets], manual_inputs: manualRows ?? [], ...(brandRows.length ? { brand_awareness_rows: brandRows } : {}) };
    return textResult(payload, payload as unknown as Record<string, unknown>);
  },
});
