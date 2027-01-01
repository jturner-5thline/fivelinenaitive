import { getReportTab, reportCompany, readReportConfig } from "../insightsReports";
import { defineTool, type ToolContext } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { resolveCustom, resolvePeriod, salesV2DataYears, type ResolvedPeriod } from "../dashboardPeriods";
import {
  ACTIVE_PIPELINE_ID, DEBT_STAGE_PIPELINES, DOLLARS_SIGNED_STAGE_LABELS, FINSERV_DEALS_ON_BOARD_LABELS,
  FINSERV_PIPELINE_ID, FINSERV_PROPOSALS_LABELS, PROPOSAL_ISSUED_STAGE_LABELS,
  computeDealsOnBoard, computeFirstEntries,
  fetchDealsOnBoardRows, fetchFirstEntryRows, yearWindow, type AnySupabase,
} from "../../dashboardTiles/stageQueries";
import { isSalesCallTitleForVariant } from "../../dashboardTiles/salesCallFilters";
import { describeFunctionError } from "../../dashboardTiles/functionError";
import { FINSERV_QBO_REALM_ID, loadFinServNewMrrAdded, loadFinServNrr, loadFinServPipelineSnapshot } from "../../dashboardTiles/finservTiles";
import { readAllPlanRows } from "../../planScenario";
import { MASTER_PLAN_KEYS, PLAN_OVERLAY_MAP, ROW_ORDER, mergeMasterPlanRows, seedPlanValue, type MetricKey } from "../../dashboardTiles/salesModelPlan";
import { SALES_BD_TZ, resolveSalesBdTiles, salesBdTiles } from "../salesBdTiles";
import { selectTiles } from "../tileSelection";
import { DEAL_TYPE_UNSUPPORTED_DEBT_TILES, SOURCED_VIA_DEBT_TILES, SOURCED_VIA_UNSUPPORTED_DEBT_TILES, debtAdvisoryTiles } from "../debtAdvisoryTiles";
import { dealTypeBreakdownInput, dealTypeInput, dealTypeMatchInput, describeDealType, loadWorkspaceDealTypes, parseDealTypeInput, type DealTypeScope } from "../dealTypeFilter";
import { DEAL_TYPE_UNSUPPORTED_SALES_V2_TILES, avgNewDealOnBoard } from "../avgNewDealOnBoard";
import { describeSourcedVia, parseSourcedVia, sourcedViaInput, sourcedViaMatchInput } from "../sourcedVia";
import { LENDER_INTEL_TZ, lenderIntelligenceTiles } from "../lenderIntelligenceTiles";

type Tile = {
  tile_key: string; tile_label: string; value: number | string | null; unit: string; subtitle: string;
  definition: string; no_data_reason?: string; details?: Record<string, unknown>; rows?: unknown[]; rows_total?: number;
};

/** Page section for tiles built without one (these dashboards have a single KPI section plus the Sales Model table). */
function withSection(tiles: Tile[]) {
  return tiles.map((t) => ({ section: t.tile_key === "sales_model" ? "sales-model" : "kpis", ...t }));
}

function page<T>(rows: T[], include: boolean, offset: number, limit: number) {
  return include ? { rows: rows.slice(offset, offset + limit), rows_total: rows.length } : {};
}

async function companyIdFor(sb: AnySupabase, ctx: ToolContext): Promise<string> {
  const { data, error } = await sb.from("company_members").select("company_id").eq("user_id", ctx.getUserId()).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.company_id) throw new Error("forbidden: the signed-in user is not a member of a company.");
  return data.company_id as string;
}

async function salesCalls(sb: AnySupabase, p: ResolvedPeriod, variant: "debt" | "finserv") {
  const { data, error } = await sb.functions.invoke("sales-calls-count", {
    body: { time_min: `${p.start}T00:00:00.000Z`, time_max: `${p.end}T23:59:59.999Z`, variant },
  });
  if (error) throw new Error(`Sales calls unavailable: sales-calls-count failed: ${await describeFunctionError(error)}`);
  const events = (Array.isArray(data?.events) ? data.events : []) as Array<{ start: string | null; title: string | null; company: string | null; user_name?: string | null }>;
  const months = new Set(p.months);
  return events.filter((e) => {
    if (!e.start || !isSalesCallTitleForVariant(e.title, variant)) return false;
    const d = new Date(e.start);
    return months.has(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  });
}

const sumBy = <T,>(byKey: Record<string, T[]>, months: string[]) => months.flatMap((m) => byKey[m] ?? []);
const mm = (n: number) => Math.round((n / 1_000_000) * 1e6) / 1e6;

async function salesDashboardV2(sb: AnySupabase, companyId: string, p: ResolvedPeriod, inc: boolean, off: number, lim: number, dealTypeScope: DealTypeScope | null = null): Promise<Tile[]> {
  const { start, end } = yearWindow(salesV2DataYears(p));
  const [debtCalls, fsCalls, dobRows, propRows, signedRows, fsDobRows, fsPropRows] = await Promise.all([
    salesCalls(sb, p, "debt"),
    salesCalls(sb, p, "finserv"),
    fetchDealsOnBoardRows(sb, start, end),
    fetchFirstEntryRows(sb, { pipelineIds: DEBT_STAGE_PIPELINES, labels: PROPOSAL_ISSUED_STAGE_LABELS, start, end }),
    fetchFirstEntryRows(sb, { pipelineIds: [ACTIVE_PIPELINE_ID], labels: DOLLARS_SIGNED_STAGE_LABELS, start, end }),
    fetchFirstEntryRows(sb, { pipelineIds: [FINSERV_PIPELINE_ID], labels: FINSERV_DEALS_ON_BOARD_LABELS, start, end }),
    fetchFirstEntryRows(sb, { pipelineIds: [FINSERV_PIPELINE_ID], labels: FINSERV_PROPOSALS_LABELS, start, end }),
  ]);
  const dob = computeDealsOnBoard(dobRows);
  const prop = computeFirstEntries(propRows, true);
  const signed = computeFirstEntries(signedRows, true);
  const fsDob = computeFirstEntries(fsDobRows, false);
  const fsProp = computeFirstEntries(fsPropRows, false);

  const avgNewDealTile = await avgNewDealOnBoard(sb, p, inc, off, lim, dealTypeScope);

  const dobDeals = sumBy(dob.byMonthKey, p.months);
  const propDeals = sumBy(prop.byMonthKey, p.months);
  const fsDobDeals = sumBy(fsDob.byMonthKey, p.months);
  const fsPropDeals = sumBy(fsProp.byMonthKey, p.months);
  const TZ = "Period boundaries are UTC calendar months.";
  const tiles: Tile[] = [
    { tile_key: "sales_calls", tile_label: "Sales Calls", value: debtCalls.length, unit: "count", subtitle: "Debt variant",
      definition: `Deduped synced calendar events whose title contains "5th Line … Financing Review" across connected teammate calendars, bucketed by event start month. ${TZ}`,
      ...page(debtCalls.map((e) => ({ start: e.start, title: e.title, company: e.company, host: e.user_name ?? null })), inc, off, lim) },
    { tile_key: "deals_on_board", tile_label: "Deals on Board", value: dobDeals.length, unit: "count", subtitle: "entered NDA / Needs List Sent",
      definition: `Distinct deals with a deal_stage_history stage_enter into NDA / Needs List Sent (any stored spelling) on the Active Pipeline, excluding John Moffitt-owned/authored entries and test deals, deduped by company name keeping the earliest entry within the fetched calendar years. ${TZ}`,
      ...page(dobDeals.map((d) => ({ deal_id: d.id, company: d.company, value: d.value, entered_at: d.created_at, current_stage: d.stage })), inc, off, lim) },
    { tile_key: "proposals_issued", tile_label: "Proposals Issued", value: propDeals.length, unit: "count", subtitle: "entered Proposal Issued",
      definition: `First stage_enter per deal into Proposal Issued ("proposal-issued"/"Proposal Issued") on the Active and In Development pipelines, test deals excluded, collapsed by company name. ${TZ}`,
      ...page(propDeals.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, entered_at: d.entered_at })), inc, off, lim) },
    avgNewDealTile,
    { tile_key: "finserv_sales_calls", tile_label: "FinServ Sales Calls", value: fsCalls.length, unit: "count", subtitle: "FinServ variant",
      definition: `Deduped calendar events titled "5th Line <> [Company] Financial Review" or "[Company] <> 5th Line: Intro" (never a Debt financing review). ${TZ} The dashboard only loads this tile after the KPI toggle is switched to FinServ; with the default Debt toggle it shows the Debt figure.`,
      ...page(fsCalls.map((e) => ({ start: e.start, title: e.title, company: e.company, host: e.user_name ?? null })), inc, off, lim) },
    { tile_key: "finserv_deals_on_board", tile_label: "FinServ Deals on Board", value: fsDobDeals.length, unit: "count", subtitle: "entered Qualification",
      definition: `First stage_enter per deal into Qualification ("fs-qualification"/"Qualification") on the FinServ pipeline, test deals excluded. ${TZ}`,
      ...page(fsDobDeals.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, entered_at: d.entered_at })), inc, off, lim) },
    { tile_key: "finserv_proposals_issued", tile_label: "FinServ Proposals Issued", value: fsPropDeals.length, unit: "count", subtitle: "entered Proposal Sent",
      definition: `First stage_enter per deal into Proposal Sent ("fs-proposal-sent"/"Proposal Sent") on the FinServ pipeline, test deals excluded. ${TZ}`,
      ...page(fsPropDeals.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, entered_at: d.entered_at })), inc, off, lim) },
  ];

  // ---- Sales Model table (Forecast / Actuals / Variance) ----
  // Same paged Operating read as the dashboard's useMasterPlanMonthly.
  const planRows = await readAllPlanRows<{ metric_key: string; period_month: string | null; target_value: number }>((from, to) =>
    sb.from("insights_metric_targets").select("metric_key, period_month, target_value")
      .or("metric_key.like.plan:sales-dashboard-v2:%,metric_key.like.plan:consolidated-debt-pipeline:%")
      .eq("company_id", companyId).eq("scenario", "operating").order("id").range(from, to));
  const master = mergeMasterPlanRows((planRows ?? []) as Array<{ metric_key: string; period_month: string | null; target_value: number }>, new Set(MASTER_PLAN_KEYS), { preferMasterPlan: true });
  const live: Partial<Record<MetricKey, Record<string, number>>> = {
    salesCalls: countByMonth(debtCalls.map((e) => e.start as string)),
    dealsOnBoard: lenMap(dob.byMonthKey),
    proposalsIssued: lenMap(prop.byMonthKey),
    dollarsSigned: Object.fromEntries(Object.entries(signed.byMonthKey).map(([k, arr]) => [k, mm(arr.reduce((s, d) => s + d.value, 0))])),
  };
  const modelRows = ROW_ORDER.map((row) => {
    const months = p.months.map((ym) => {
      const [y, m] = ym.split("-").map(Number);
      const overlay = PLAN_OVERLAY_MAP[row.key];
      const mp = overlay ? master[overlay.widgetKey]?.[ym] : undefined;
      const forecast = mp !== undefined && Number.isFinite(mp) ? mp / overlay!.divisor : seedPlanValue(row.key, y, m - 1);
      const liveMap = live[row.key];
      const actual = liveMap ? liveMap[ym] ?? 0 : null;
      return { month: ym, forecast, actual, variance: actual == null ? null : actual - forecast };
    });
    const tracked = !!live[row.key];
    const forecast = months.reduce((s, r) => s + r.forecast, 0);
    const actual = tracked ? months.reduce((s, r) => s + (r.actual ?? 0), 0) : null;
    return {
      row_key: row.key, row_label: row.label, unit: row.type === "money" ? "usd_mm" : "count",
      forecast, actual, variance: actual == null ? null : actual - forecast,
      ...(tracked ? {} : { no_data_reason: "not_tracked_in_live_actuals" }),
      months,
    };
  });
  tiles.push({
    tile_key: "sales_model", tile_label: "Sales Model", value: null, unit: "table", subtitle: "Forecast · Actuals · Variance",
    definition: "Forecast = saved Master Plan target for the month (plan:consolidated-debt-pipeline; legacy plan:sales-dashboard-v2 only for a metric and calendar year with no Master Plan rows; currency ÷ 1,000,000 → $MM), else the authored 2026 Jan–Sep seed, else 0; unsaved on-screen forecast edits are not included. Actuals are live only for Sales Calls, Deals on Board, Proposals Issued and Dollars Signed; every other row shows \"—\" in the UI and returns actual = null with no_data_reason. Dollars Signed = first entry per deal into Final Credit Items or any later stage (Terms Issued, In Due Diligence, Funded/Invoiced) on the Active Pipeline, collapsed by company name, in $MM; it does not use deals.terms_signed_at. Clients Signed has no live actual.",
    details: { rows: modelRows },
  });
  return tiles;
}

function countByMonth(isos: string[]) {
  const out: Record<string, number> = {};
  for (const iso of isos) { const d = new Date(iso); const k = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; out[k] = (out[k] ?? 0) + 1; }
  return out;
}
const lenMap = <T,>(m: Record<string, T[]>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.length]));

async function finservMetrics(sb: AnySupabase, companyId: string, p: ResolvedPeriod, inc: boolean, off: number, lim: number): Promise<Tile[]> {
  const [snap, newMrr, nrr, pnlRes] = await Promise.all([
    loadFinServPipelineSnapshot(sb, p.end),
    loadFinServNewMrrAdded(sb, companyId, p.start, p.end),
    loadFinServNrr(sb, p.start, p.end),
    sb.from("qbo_pnl_snapshots").select("income_total, fetched_at").eq("company_id", companyId).eq("realm_id", FINSERV_QBO_REALM_ID)
      .eq("accounting_method", "Accrual").eq("period_start", p.start).eq("period_end", p.end).maybeSingle(),
  ]);
  if (pnlRes.error) throw new Error(pnlRes.error.message);
  const revenue = pnlRes.data ? Number(pnlRes.data.income_total ?? 0) : null;
  const avg = revenue == null ? null : snap.totalClients > 0 ? revenue / snap.totalClients : 0;
  const asOf = `as of ${snap.asOf.toISOString()} (end of ${p.end}, capped at now; evaluated in server time)`;
  return [
    { tile_key: "total_clients", tile_label: "Total Clients", value: snap.totalClients, unit: "count", subtitle: "Active Clients at end of selected period",
      definition: `Distinct FinServ clients (CRM company, else normalized name) in Active Client at the period end; before May 2026 a deal also counts if its contract started by then and it had not exited Active Client or passed its contract end date. Test deals are not filtered here, matching the tile. ${asOf}`,
      ...page(snap.clients, inc, off, lim) },
    { tile_key: "total_mrr", tile_label: "Total MRR", value: snap.totalMrr, unit: "usd", subtitle: "Sum of MRR across active FinServ pipeline deals",
      definition: `Sum of deals.mrr on FinServ deals counting toward MRR at the period end (open, non-churned/lost/in-development deals plus clients counted active under the pre-May-2026 rule). ${asOf}` },
    { tile_key: "avg_revenue_per_client", tile_label: "Avg. Revenue / Client", value: avg, unit: "usd", subtitle: "period revenue ÷ active clients",
      definition: "Total Revenue (below) ÷ Total Clients.",
      ...(avg == null ? { no_data_reason: "revenue_snapshot_not_cached" } : {}) },
    { tile_key: "finserv_clients_signed", tile_label: "FinServ Clients Signed", value: newMrr.deals.length, unit: "count", subtitle: 'Entered "Active Client"',
      definition: "Distinct FinServ deals whose first stage_enter into Active Client (fs-closed-won / \"Active Client\") falls in the period (UTC dates), test deals excluded.",
      ...page(newMrr.deals, inc, off, lim) },
    { tile_key: "mrr_signed", tile_label: "MRR Signed", value: newMrr.total, unit: "usd", subtitle: 'MRR of deals entering "Active Client"',
      definition: "Sum of deals.mrr for the FinServ Clients Signed deals." },
    { tile_key: "net_revenue_retention", tile_label: "Net Revenue Retention", value: nrr.nrr == null ? null : Math.round(nrr.nrr * 10) / 10, unit: "percent",
      subtitle: `QBO FinServ · prior-period billed customers (${nrr.prior.start} → ${nrr.prior.end})`,
      definition: "QuickBooks invoices (5th Line Financial Services realm): revenue this period from customers billed in the immediately preceding window of equal length ÷ their revenue in that prior window. New customers are excluded.",
      ...(nrr.nrr == null ? { no_data_reason: "no_prior_period_revenue" } : {}),
      details: { comparison_window: nrr.prior, customer_count: nrr.customers.length, prior_total: nrr.priorTotal, current_total: nrr.currentTotal },
      ...page(nrr.customers, inc, off, lim) },
    { tile_key: "total_revenue", tile_label: "Total Revenue", value: revenue, unit: "usd", subtitle: "QBO P&L Total Income · 5th Line Financial Services, LLC",
      definition: "Accrual P&L Total Income from the cached QuickBooks snapshot whose period exactly matches the selected start/end dates. The connector only reads cached snapshots; it never triggers a QuickBooks sync.",
      ...(revenue == null ? { no_data_reason: "revenue_snapshot_not_cached: open the dashboard for this period once to cache it" } : { details: { fetched_at: pnlRes.data?.fetched_at ?? null } }) },
  ];
}

export default defineTool({
  name: "get_dashboard_tile_values",
  title: "Get Insights dashboard tile values",
  description:
    "Read-only. management-review returns JT/JM/SW report KPI values, targets, definitions and sources (tab defaults all); unsupported live resolvers explicitly return null. Returns the values shown on Insights dashboard tiles for one or more periods, using the same shared queries the dashboards use: sales-bd-page (Meetings w/ Existing Referral Sources, New Referral Sources Added, Qualified Referral Sources = sources whose first deal that went on the board (NDA / Needs List Sent or later) was sent over in the period and within 90 days of the source being added, Deals & Dollars on the Board, Conversion Rate), sales-dashboard-v2 (Sales Calls, Deals on Board, Proposals Issued, Avg. New Deal on Board, FinServ KPI tiles, and every Sales Model row with forecast/actual/variance; untracked actuals return null with no_data_reason), finserv-financial-metrics (Total Clients, Total MRR, Avg. Revenue / Client, Clients Signed, MRR Signed, Net Revenue Retention, Total Revenue), consolidated-debt-pipeline = Debt Advisory Metrics SALES section (Deals on the Board, Proposals Issued, Debt Deals Signed / Dollars Signed, Terms Issued, Terms Signed, Deals Closed, Average Deal on the Board, Average Deal Signed, Average Revenue per Deal Signed, Average Deal Closed, Average Revenue per Deal Closed, Revenue per Deal Hour; Owner = All / Manager = All) plus the OTHER METRICS section (Signed to Submission, Signed to Terms Issued, Signed to Terms Signed, Submission to Terms Signed, Submission to Closed, Total Revenue Opportunity, Terms Conversion Rate, Avg. Term Sheets / Deal — the last two are trailing 12 months ending at the period, window in details), lender-intelligence (Active Lenders = distinct funding sources for the whole requested period, so a custom range returns one de-duplicated count, never a sum of months; New Qualified Lenders = the dashboard's server-side calculation, which ignores bulk-import batches; avg_lender_response_time = average of each lender's median reply hours and lender_reply_rate = average of each lender's reply rate, both for stored emails SENT to funding-source contacts in the period, with median, counts, deal first-response timing and pct_backfilled in details). Every tile carries a section field (e.g. sales, other-metrics, kpis, sales-model); ratio tiles return numerator and denominator in details; null values carry no_data_reason. Each tile includes a one-sentence definition and time-zone basis. Stage spellings are matched at read time; stored data is never changed. Optional tiles = list of tile_key values to return only those tiles (sales-bd-page skips computing the rest; e.g. [meetings_with_referral_sources, new_referral_sources_added]). sales-bd-page shares its lookups across all requested periods (12+ months per call); if a period cannot finish within the request time budget, the call still succeeds with complete=false and incomplete_periods listing the period, tiles and reason, and those tiles return value null with no_data_reason starting not_computed:. Optional sourced_via (consolidated-debt-pipeline only), e.g. \"Inbound\": returns Deals on the Board / Dollars on the Board and the other deal-count tiles (Proposals Issued, Debt Deals Signed, Terms Issued, Terms Signed, Deals Closed, Average Deal on the Board / Signed / Closed) using the same calculation restricted to deals with that Sourced Via tag; firm-level tiles (QuickBooks revenue, deal hours, conversion cohorts, Total Revenue Opportunity, Terms Conversion) are omitted and listed in sourced_via_unsupported_tiles. Optional deal_type (consolidated-debt-pipeline, and Avg. New Deal on Board on sales-dashboard-v2): one Deal Type or a list, by id or label, case-insensitive, e.g. deal_type=\"abl\" or [\"Growth Capital\",\"refinancing\"]; \"(none)\" = deals with no valid workspace Deal Type (empty, free text or unknown values). Every supported tile uses its normal calculation restricted to matching deals: Deals on the Board, Average Deal on the Board, Proposals Issued, Debt Deals Signed, Average Deal Signed, Terms Issued, Terms Signed, Deals Closed, Average Deal Closed, the five conversion tiles, Terms Conversion Rate and Avg. Term Sheets / Deal (trailing windows are filtered inside the window; ratio tiles with no matching deals return null with no_data_reason). deal_type_match: \"any\" (default) counts a multi-type deal under each of its types; \"primary\" uses only the first stored type, so the types plus (none) add up exactly to the unfiltered value, e.g. deal_type_match=\"primary\". breakdown=\"deal_type\" keeps each tile's normal value and adds details.by_deal_type with one entry per workspace Deal Type plus (none) (value, dollars / numerator / denominator / cohort_deals where the tile has them, zeros included), so one call returns every type for a period. Firm-level tiles (QuickBooks revenue per deal, Revenue per Deal Hour, Total Revenue Opportunity; on sales-dashboard-v2 everything except Avg. New Deal on Board) are omitted when deal_type is set and listed in deal_type_unsupported_tiles. deal_type and sourced_via can be combined (a deal must satisfy both); the response echoes deal_type, deal_type_match and breakdown, and with include_rows each row carries the deal's deal_type ids. Set include_rows for paginated drill rows.",
  inputSchema: {
    tab: z.enum(["jt","jm","sw","all"]).default("all").describe("Report tab for management-review."),
    dashboard_id: z.enum(["management-review", "sales-bd-page", "sales-dashboard-v2", "finserv-financial-metrics", "consolidated-debt-pipeline", "lender-intelligence"]),
    view: z.enum(["month", "quarter", "custom"]).default("month"),
    period: z.string().trim().max(10).optional().describe('"YYYY-MM" (month view) or "YYYY-QN" (quarter view).'),
    periods: z.array(z.string().trim().max(10)).max(60).optional().describe("Several periods in one call; overrides period."),
    from: z.string().trim().max(10).optional().describe("Custom view start YYYY-MM-DD."),
    to: z.string().trim().max(10).optional().describe("Custom view end YYYY-MM-DD."),
    tiles: z.array(z.string().trim().min(1).max(80)).max(40).optional()
      .describe('Optional tile_key filter, e.g. ["meetings_with_referral_sources","new_referral_sources_added"]. Only those tiles are returned; for sales-bd-page the others are not computed at all. Not used by management-review.'),
    sourced_via: sourcedViaInput,
    sourced_via_match: sourcedViaMatchInput,
    deal_type: dealTypeInput,
    deal_type_match: dealTypeMatchInput,
    breakdown: dealTypeBreakdownInput,
    include_rows: z.boolean().default(false),
    rows_limit: z.number().int().min(1).max(500).default(100),
    rows_offset: z.number().int().min(0).default(0),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ dashboard_id, tab, view, period, periods, from, to, tiles, sourced_via, sourced_via_match, deal_type, deal_type_match, breakdown, include_rows, rows_limit, rows_offset }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const { filter: sourceFilter, error: sourceError } = parseSourcedVia(sourced_via, sourced_via_match);
    if (sourceError) return errorResult(sourceError);
    if (sourceFilter && dashboard_id !== "consolidated-debt-pipeline") {
      return errorResult('sourced_via is supported only for dashboard_id "consolidated-debt-pipeline" (Deals & Dollars on the Board). For other deal totals by source use get_pipeline_metrics or list_deals with sourced_via.');
    }
    if (sourceFilter && tiles?.length) {
      const unsupported = tiles.filter((t) => !(SOURCED_VIA_DEBT_TILES as readonly string[]).includes(t));
      if (unsupported.length) return errorResult(`These tiles cannot be filtered by sourced_via: ${unsupported.join(", ")}. Supported: ${SOURCED_VIA_DEBT_TILES.join(", ")}.`);
    }
    const wantsDealType = deal_type != null || breakdown != null;
    if (wantsDealType && dashboard_id !== "consolidated-debt-pipeline" && dashboard_id !== "sales-dashboard-v2") {
      return errorResult('deal_type and breakdown are supported only for dashboard_id "consolidated-debt-pipeline" and the Avg. New Deal on Board tile on "sales-dashboard-v2". For deal totals by type use get_pipeline_metrics (by_type).');
    }
    let resolved: ResolvedPeriod[];
    try {
      if (view === "custom") {
        if (!from || !to) return errorResult("custom view requires from and to (YYYY-MM-DD).");
        resolved = [resolveCustom(from, to)];
      } else {
        const list = periods?.length ? periods : period ? [period] : [];
        if (!list.length) return errorResult("Provide period or periods.");
        resolved = list.map(resolvePeriod);
        const wrong = resolved.find((r) => (view === "month") !== (r.months.length === 1 && !/Q/.test(r.period)));
        if (wrong) return errorResult(`Period ${wrong.period} does not match view "${view}".`);
      }
      const sb = supabaseForUser(ctx) as AnySupabase;
      let dealTypeScope: DealTypeScope | null = null;
      if (wantsDealType) {
        const types = await loadWorkspaceDealTypes(sb, ctx.getUserId());
        const parsed = parseDealTypeInput(deal_type, types);
        if (parsed.error) return errorResult(parsed.error);
        dealTypeScope = { types, filter: parsed.filter, match: deal_type_match, breakdown: breakdown === "deal_type" };
        const unsupportedForType = dashboard_id === "consolidated-debt-pipeline" ? DEAL_TYPE_UNSUPPORTED_DEBT_TILES : DEAL_TYPE_UNSUPPORTED_SALES_V2_TILES;
        const asked = dealTypeScope.filter ? (tiles ?? []).filter((t) => unsupportedForType.includes(t)) : [];
        if (asked.length) return errorResult(`These tiles cannot be filtered by deal_type: ${asked.join(", ")}.`);
      }
      const dealTypeEcho = (unsupported: string[]) => (dealTypeScope ? { ...describeDealType(dealTypeScope), deal_type_unsupported_tiles: unsupported } : {});
      if (dashboard_id === "consolidated-debt-pipeline") {
        const debtOut = selectTiles(await debtAdvisoryTiles(sb, resolved, include_rows, rows_offset, rows_limit, new Date(), sourceFilter, dealTypeScope), tiles, dashboard_id);
        if ("error" in debtOut) return errorResult(debtOut.error);
        const payload = {
          dashboard_id, view, time_zone: "UTC",
          ...(sourceFilter ? { sourced_via_filter: describeSourcedVia(sourceFilter), sourced_via_unsupported_tiles: SOURCED_VIA_UNSUPPORTED_DEBT_TILES } : {}),
          ...dealTypeEcho(DEAL_TYPE_UNSUPPORTED_DEBT_TILES),
          periods: debtOut.periods,
        };
        return textResult(payload, payload);
      }
      if (dashboard_id === "sales-dashboard-v2" && dealTypeScope?.filter) {
        // Only Avg. New Deal on Board can be filtered here; the other tiles are not computed.
        const filtered = [];
        for (const p of resolved) {
          filtered.push({ period: p.period, start: p.start, end: p.end, tiles: withSection([await avgNewDealOnBoard(sb, p, include_rows, rows_offset, rows_limit, dealTypeScope)]) });
        }
        const picked = selectTiles(filtered, tiles, dashboard_id);
        if ("error" in picked) return errorResult(picked.error);
        const payload = { dashboard_id, view, time_zone: "UTC", ...dealTypeEcho(DEAL_TYPE_UNSUPPORTED_SALES_V2_TILES), periods: picked.periods };
        return textResult(payload, payload);
      }
      if (dashboard_id === "management-review") {
        if (view === "custom") return errorResult("Use get_insights_dashboard_tab with report_period for custom-date report reads.");
        const companyId = await reportCompany(sb, ctx);
        const config = await readReportConfig(sb, companyId);
        const output = [];
        for (const p of resolved) {
          const tabs = [];
          for (const id of tab === "all" ? ["jt","jm","sw"] : [tab]) tabs.push(await getReportTab(sb,companyId,id,p,config));
          output.push({ period:p.period, start:p.start, end:p.end, tabs });
        }
        return textResult({ dashboard_id,view,periods:output },{ dashboard_id });
      }
      if (dashboard_id === "sales-bd-page") {
        const picked = resolveSalesBdTiles(tiles);
        if ("error" in picked) return errorResult(picked.error);
      }
      const companyId = await companyIdFor(sb, ctx);
      if (dashboard_id === "lender-intelligence") {
        const lenderOut = selectTiles(await lenderIntelligenceTiles(sb, companyId, resolved, include_rows, rows_offset, rows_limit), tiles, dashboard_id);
        if ("error" in lenderOut) return errorResult(lenderOut.error);
        const payload = { dashboard_id, view, time_zone: LENDER_INTEL_TZ, periods: lenderOut.periods };
        return textResult(payload, payload);
      }
      if (dashboard_id === "sales-bd-page") {
        // All periods share one set of lookups; slow periods come back as incomplete instead of failing the call.
        const bd = await salesBdTiles(sb, ctx.getUserId(), companyId, resolved, {
          tiles, includeRows: include_rows, rowsOffset: rows_offset, rowsLimit: rows_limit,
        });
        const payload = {
          dashboard_id, view, time_zone: SALES_BD_TZ,
          periods: bd.periods.map((p) => ({ ...p, tiles: withSection(p.tiles) })),
          complete: bd.incomplete.length === 0,
          ...(bd.incomplete.length ? { incomplete_periods: bd.incomplete } : {}),
        };
        return textResult(payload, payload);
      }
      const out = [];
      for (const p of resolved) {
        const periodTiles = dashboard_id === "sales-dashboard-v2"
          ? await salesDashboardV2(sb, companyId, p, include_rows, rows_offset, rows_limit, dealTypeScope)
          : await finservMetrics(sb, companyId, p, include_rows, rows_offset, rows_limit);
        out.push({ period: p.period, start: p.start, end: p.end, tiles: withSection(periodTiles) });
      }
      const selected = selectTiles(out, tiles, dashboard_id);
      if ("error" in selected) return errorResult(selected.error);
      const payload = { dashboard_id, view, time_zone: "UTC", ...dealTypeEcho(DEAL_TYPE_UNSUPPORTED_SALES_V2_TILES), periods: selected.periods };
      return textResult(payload, payload);
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
