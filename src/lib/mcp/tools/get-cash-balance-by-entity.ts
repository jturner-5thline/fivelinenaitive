import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { CASH_ENTITIES, CASH_HISTORY_START_MONTH, cashTotal, fetchCashBalanceSeries } from "../../dashboardTiles/cashBalanceByEntity";

const MONTH = /^\d{4}-\d{2}$/;

export default defineTool({
  name: "get_cash_balance_by_entity",
  title: "Get monthly cash balance by entity",
  description:
    "Read-only. Month-end cash for each QuickBooks entity (5th Line Capital, Capital Advisors, Technologies, Financial Services), as shown in the Controller Dashboard chart \"Monthly Cash Balance by Entity\": cash is the \"Total Bank Accounts\" line of the stored QBO Balance Sheet dated the last day of the month and taken after that month closed. Returns one row per month and entity (month, realm_id, entity_name, cash, source_period_end) from Jan 2025, plus the current month as month_to_date from the most recent synced balance sheet, and a total per month. Nothing is estimated or carried forward: a month without a stored balance sheet has cash null and a note. Never syncs or changes QuickBooks data.",
  inputSchema: {
    from_month: z.string().regex(MONTH).optional().describe(`First month YYYY-MM (default and earliest: ${CASH_HISTORY_START_MONTH}).`),
    to_month: z.string().regex(MONTH).optional().describe("Last month YYYY-MM inclusive (default: the current month)."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ from_month, to_month }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    try {
      const series = await fetchCashBalanceSeries(supabaseForUser(ctx));
      const months = series.months.filter((m) => (!from_month || m.month >= from_month) && (!to_month || m.month <= to_month));
      const rows = months.flatMap((m) => m.points.map((p) => ({
        month: m.month,
        realm_id: p.realmId,
        entity_name: p.entityName,
        cash: p.cash,
        source_period_end: p.sourcePeriodEnd,
        month_to_date: m.isMonthToDate,
        report_basis: p.reportBasis,
        synced_at: p.syncedAt,
        note: p.note,
      })));
      const totals = months.map((m) => {
        const t = cashTotal(m);
        return { month: m.month, label: m.label, month_end: m.monthEnd, month_to_date: m.isMonthToDate, as_of: m.asOf, total_cash: t.total, complete: t.missing.length === 0, missing_entities: t.missing };
      });
      const payload = {
        definition: "Cash = Total Bank Accounts on the stored QBO Balance Sheet at month-end; the current month is month-to-date.",
        entities: CASH_ENTITIES.map((e) => ({ realm_id: e.realmId, entity_name: e.name })),
        today: series.today,
        last_synced_at: series.lastSyncedAt,
        month_count: months.length,
        series: rows,
        totals,
      };
      return textResult(payload, payload as unknown as Record<string, unknown>);
    } catch (e) { return errorResult(e instanceof Error ? e.message : "Cash balance read failed"); }
  },
});
