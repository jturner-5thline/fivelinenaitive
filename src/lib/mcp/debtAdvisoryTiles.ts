/**
 * Debt Advisory Metrics (consolidated-debt-pipeline) SALES and OTHER METRICS
 * tiles for the read-only get_dashboard_tile_values tool. Uses the same shared
 * calculations as the dashboard (src/lib/dashboardTiles/debtStageEntry,
 * debtConversion, termsConversion). Each metric is read once for all requested
 * periods, then computed in memory.
 */
import {
  DEBT_ACTIVE_PIPELINE_ID, DEBT_IN_DEVELOPMENT_PIPELINE_ID, DEBT_REALM_ID,
  computeStageEntryMetric, fetchEligibleHourRows, fetchInvoiceRows, fetchStageEntryRows,
  rollingAnchor, rollingMonthsWindow, stageEntryFetchWindow, sumInWindow,
  type AnySb, type StageEntryMetricOptions, type StageRow,
} from "../dashboardTiles/debtStageEntry";
import {
  CONVERSION_STAGE_LABELS, OTHER_METRICS_CONVERSION_TITLES, PIPELINE_CONVERSION_DEFS, TTM_CONVERSION_SPECS,
  computeCohortConversion, computeTotalRevenueOpportunity, fetchLifetimeStageDealIds, fetchTotalRevenueOpportunityRows,
} from "../dashboardTiles/debtConversion";
import { loadTermsConversion, summarizeTermsConversion, termsConversionTtmWindow } from "../dashboardTiles/termsConversion";
import { zonedTime, type ResolvedPeriod } from "./dashboardPeriods";
import { describeSourcedVia, fetchSourcedViaByDealId, filterRowsBySourcedVia, type SourcedViaFilter } from "./sourcedVia";
import { NO_DEAL_TYPE, dealTypeBreakdownKeys, dealTypePredicate, fetchDealTypesByDealId, type DealTypeScope } from "./dealTypeFilter";

/** One dashboard tile; `section` names the page section it sits in (e.g. "sales", "other-metrics"). */
export type DashboardTile = {
  section: string; tile_key: string; tile_label: string; value: number | string | null; unit: string; subtitle: string;
  definition: string; no_data_reason?: string; details?: Record<string, unknown>; rows?: unknown[]; rows_total?: number;
};
type Tile = DashboardTile;

/** The Terms Conversion tiles use the viewer's local day boundaries; the connector uses the team's zone. */
export const TERMS_CONVERSION_TZ = "America/Chicago";
const pct1 = (r: number | null) => (r == null ? null : Math.round(r * 1000) / 10);
const conversionKey = (title: string) => title.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

const DEBT_PIPES = [DEBT_ACTIVE_PIPELINE_ID, DEBT_IN_DEVELOPMENT_PIPELINE_ID];
const NDA_LABELS = ["ndaneeds-list-sent", "NDA/Needs List Sent", "NDA / Needs List Sent", "NDA/NEEDS LIST SENT", "NDA / NEEDS LIST SENT"];
const SIGNED = ["final-credit-items", "terms-issued", "in-due-diligence", "funded-invoiced"];
const TZ = "Period boundaries are UTC calendar dates (00:00:00Z start → 23:59:59.999Z end), as on the dashboard.";
const TEST = "test deals (Test-Niki's Store, Example Deal, names starting \"test \") excluded";

interface MetricSpec { stages: string[]; pipes: string[]; opts: StageEntryMetricOptions }
const SPECS: Record<string, MetricSpec> = {
  onBoard: { stages: ["ndaneeds-list-sent"], pipes: DEBT_PIPES, opts: {
    excludeDealOwners: ["John Moffitt"], excludeChangedByUserIds: ["2e65a4b1-bd94-46ef-87c6-9afe697b3180"],
    historyPipelineIds: [DEBT_ACTIVE_PIPELINE_ID], exactStageLabels: NDA_LABELS, calendarYearDedupe: true } },
  proposals: { stages: ["proposal-issued"], pipes: DEBT_PIPES, opts: { exactStageLabels: ["proposal-issued", "Proposal Issued"], calendarYearDedupe: true } },
  signed: { stages: SIGNED, pipes: DEBT_PIPES, opts: { firstEverInWindow: true, historyPipelineIds: [DEBT_ACTIVE_PIPELINE_ID] } },
  termsIssued: { stages: ["terms-issued"], pipes: DEBT_PIPES, opts: {} },
  termsSigned: { stages: ["in-due-diligence"], pipes: DEBT_PIPES, opts: {} },
  closedOnly: { stages: ["funded-invoiced"], pipes: [DEBT_ACTIVE_PIPELINE_ID], opts: {} },
  closedAny: { stages: ["funded-invoiced", "closed-won"], pipes: [DEBT_ACTIVE_PIPELINE_ID], opts: {} },
  // Other Metrics conversion denominators (ttmCounts). Signed TTM reuses `signed` (identical spec).
  submittedTtm: TTM_CONVERSION_SPECS.submittedToLenders,
};
/** Which fetched spec backs each TTM conversion stage. */
const TTM_SPEC_KEY = { finalCreditItems: "signed", submittedToLenders: "submittedTtm" } as const;

const minStr = (xs: string[]) => xs.reduce((a, b) => (b < a ? b : a));
const maxStr = (xs: string[]) => xs.reduce((a, b) => (b > a ? b : a));

/** Tiles a Sourced Via filter can apply to: deal counts, deal dollars and per-deal averages. */
export const SOURCED_VIA_DEBT_TILES = [
  "deals_on_the_board", "proposals_issued", "debt_deals_signed", "terms_issued", "terms_signed", "deals_closed",
  "average_deal_on_the_board", "average_deal_signed", "average_deal_closed",
] as const;
/** Firm-level figures (QuickBooks revenue, deal hours, funding-source cohorts, live snapshot) cannot be split by a deal's lead source. */
export const SOURCED_VIA_UNSUPPORTED_DEBT_TILES = [
  "average_revenue_per_deal_signed", "average_revenue_per_deal_closed", "revenue_per_deal_hour",
  "total_revenue_opportunity", "terms_conversion_rate", "avg_term_sheets_per_deal", "signed_to_submission",
  "signed_to_terms_issued", "signed_to_terms_signed", "submission_to_terms_signed", "submission_to_closed",
];
const DEAL_SPEC_KEYS = ["onBoard", "proposals", "signed", "termsIssued", "termsSigned", "closedOnly", "closedAny"];
/** Firm-level figures (QuickBooks revenue, deal hours, live fee snapshot) cannot be split by Deal Type; every other tile can. */
export const DEAL_TYPE_UNSUPPORTED_DEBT_TILES = [
  "average_revenue_per_deal_signed", "average_revenue_per_deal_closed", "revenue_per_deal_hour", "total_revenue_opportunity",
];
const BREAKDOWN_DETAIL_FIELDS = ["dollars", "numerator", "denominator", "cohort_deals", "excluded_zero_lender_deals", "total_terms_or_later", "total_in_scope_funding_sources"];

type Pred = ((dealId: string) => boolean) | null;
type StageMetric = ReturnType<typeof computeStageEntryMetric>;
type MetricFn = (k: string, startDate: string, endDate: string) => StageMetric;

/** The tile's deals narrowed to those matching the Deal Type (applied after the tile's own company collapse, so types reconcile to the tile). */
function restrictMetric(m: StageMetric, pred: Pred): StageMetric {
  if (!pred) return m;
  const deals = m.deals.filter((d) => pred(d.deal_id));
  return { count: deals.length, dollarVolume: deals.reduce((s, d) => s + d.value, 0), mrr: deals.reduce((s, d) => s + (d.mrr ?? 0), 0), deals };
}

function restrictTerms(t: Awaited<ReturnType<typeof loadTermsConversion>>, pred: Pred) {
  if (!pred) return t;
  const dealRates = t.dealRates.filter((d) => pred(d.deal_id));
  return {
    ...t, dealRates, dealCount: dealRates.length,
    numerator: dealRates.reduce((s, d) => s + d.numerator, 0), denominator: dealRates.reduce((s, d) => s + d.denominator, 0),
  };
}

function breakdownEntry(label: string, tile: Tile | undefined) {
  const details = tile?.details ?? {};
  return {
    label, value: tile?.value ?? null,
    ...Object.fromEntries(BREAKDOWN_DETAIL_FIELDS.filter((f) => f in details).map((f) => [f, details[f]])),
    ...(tile?.no_data_reason ? { no_data_reason: tile.no_data_reason } : {}),
  };
}

export async function debtAdvisoryTiles(sb: AnySb, periods: ResolvedPeriod[], inc: boolean, off: number, lim: number, now = new Date(), sourceFilter: SourcedViaFilter | null = null, dealType: DealTypeScope | null = null) {
  const windows = periods.map((p) => {
    const anchor = rollingAnchor(p.end, now);
    return { p, anchor, six: rollingMonthsWindow(anchor, 6), twelve: rollingMonthsWindow(anchor, 12) };
  });
  const allStarts = windows.flatMap((w) => [stageEntryFetchWindow(w.p.start, w.p.end, { calendarYearDedupe: true }).start, w.six.startDate, w.twelve.startDate]);
  const allEnds = windows.flatMap((w) => [w.p.end, w.anchor]);
  const wide = { start: minStr(allStarts), end: maxStr(allEnds) };

  const keys = sourceFilter ? DEAL_SPEC_KEYS : Object.keys(SPECS);
  const fetched = await Promise.all([
    ...keys.map((k) => fetchStageEntryRows(sb, SPECS[k].stages, wide, SPECS[k].pipes, { ...SPECS[k].opts, paginate: true })),
  ]);
  const rowsBy: Record<string, StageRow[]> = Object.fromEntries(keys.map((k, i) => [k, fetched[i]]));
  if (sourceFilter) {
    // Filter stage-entry rows by the deal's Sourced Via before the per-company collapse, then compute exactly as the tiles do.
    const sources = await fetchSourcedViaByDealId(sb, keys.flatMap((k) => rowsBy[k].map((r) => String(r.deal_id))));
    for (const k of keys) rowsBy[k] = filterRowsBySourcedVia(rowsBy[k], sources, sourceFilter);
  }
  // Firm-level reads are skipped when a Sourced Via filter is on (those tiles are omitted).
  const firm = sourceFilter ? null : await (async () => {
    const twelveStart = minStr(windows.map((w) => w.twelve.startDate));
    const anchorEnd = maxStr(windows.map((w) => w.anchor));
    const [invoices, hours, lifetime, troRows] = await Promise.all([
      fetchInvoiceRows(sb, DEBT_REALM_ID, twelveStart, anchorEnd),
      fetchEligibleHourRows(sb, DEBT_PIPES, twelveStart, anchorEnd),
      fetchLifetimeStageDealIds(sb, true),
      fetchTotalRevenueOpportunityRows(sb),
    ]);
    // Trailing 12 months ending at each period's end month, like the dashboard tiles.
    const termsWindows = periods.map((p) => termsConversionTtmWindow(p.end, now));
    const termsByPeriod = await Promise.all(termsWindows.map((w) => loadTermsConversion(
      sb,
      zonedTime(w.startDate, "00:00:00", TERMS_CONVERSION_TZ).toISOString(),
      zonedTime(w.endDate, "23:59:59", TERMS_CONVERSION_TZ).toISOString(),
      true,
    )));
    return { invoices, hours, lifetime, tro: computeTotalRevenueOpportunity(troRows), termsWindows, termsByPeriod };
  })();

  // Each metric window is computed once, then narrowed per Deal Type in memory.
  const metricCache = new Map<string, StageMetric>();
  const baseMetric: MetricFn = (k, startDate, endDate) => {
    const cacheKey = `${k}|${startDate}|${endDate}`;
    let m = metricCache.get(cacheKey);
    if (!m) {
      const spec = SPECS[k];
      m = computeStageEntryMetric(rowsBy[k], spec.stages, { startDate, endDate }, spec.pipes, spec.opts, stageEntryFetchWindow(startDate, endDate, spec.opts));
      metricCache.set(cacheKey, m);
    }
    return m;
  };
  const metricFor = (pred: Pred): MetricFn => (k, s, e) => restrictMetric(baseMetric(k, s, e), pred);
  const avg = (num: number, den: number) => (den > 0 ? num / den : null);

  const mainTiles = ({ p, anchor, six, twelve }: DebtWindow, periodIndex: number, pred: Pred, inc: boolean): Tile[] => {
    if (!firm) throw new Error("Firm-level Debt Advisory data was not loaded.");
    const { invoices, hours, lifetime, tro, termsWindows, termsByPeriod } = firm;
    const metric = metricFor(pred);
    const drill = (deals: StageMetric["deals"]) => drillRows(deals, inc, off, lim);
    const onBoard = metric("onBoard", p.start, p.end);
    const proposals = metric("proposals", p.start, p.end);
    const signed = metric("signed", p.start, p.end);
    const termsIssued = metric("termsIssued", p.start, p.end);
    const termsSigned = metric("termsSigned", p.start, p.end);
    const closed = metric("closedOnly", p.start, p.end);
    const signed6 = metric("signed", six.startDate, six.endDate);
    const signed12 = metric("signed", twelve.startDate, twelve.endDate);
    const closed6 = metric("closedAny", six.startDate, six.endDate);
    const closed12 = metric("closedAny", twelve.startDate, twelve.endDate);
    const rev12 = sumInWindow(invoices, (r) => r.txn_date, (r) => r.total_amt, twelve.startDate, twelve.endDate);
    const hrs12 = sumInWindow(hours, (r) => r.week_start_date, (r) => r.hours, twelve.startDate, twelve.endDate);
    const ttm = `trailing window ${twelve.startDate} → ${twelve.endDate}`;
    const six6 = `trailing window ${six.startDate} → ${six.endDate}`;
    const anchorNote = `Rolling windows end at the last day of the period's end month, capped at the current month (${anchor}).`;

    const countTile = (key: string, label: string, m: typeof onBoard, subtitle: string, definition: string): Tile => ({
      section: "sales", tile_key: key, tile_label: label, value: m.count, unit: "count", subtitle: `${subtitle} · $${Math.round(m.dollarVolume).toLocaleString("en-US")}`,
      definition, details: { dollars: m.dollarVolume }, ...drill(m.deals),
    });
    const avgTile = (key: string, label: string, v: number | null, unit: string, subtitle: string, definition: string, details: Record<string, unknown>, reason: string): Tile => ({
      section: "sales", tile_key: key, tile_label: label, value: v, unit, subtitle, definition, details, ...(v == null ? { no_data_reason: reason } : {}),
    });

    const tiles: Tile[] = [
      countTile("deals_on_the_board", "Deals on the Board", onBoard, "entered NDA / Needs List Sent",
        `First stage_enter per deal into NDA / Needs List Sent (exact spellings ${NDA_LABELS.join(", ")}) logged while the deal was on the Active Pipeline, for deals now on the Active or In Development pipeline; excludes entries on deals owned by John Moffitt or authored by him and ${TEST}; collapsed by company name per calendar year keeping the earliest entry; $ = deal value at the time of entry. ${TZ}`),
      countTile("proposals_issued", "Proposals Issued", proposals, "entered Proposal Issued",
        `First stage_enter per deal into Proposal Issued ("proposal-issued"/"Proposal Issued") on the Active or In Development pipelines; ${TEST}; collapsed by company name per calendar year keeping the earliest entry; $ = deal value at the time of entry. ${TZ}`),
      countTile("debt_deals_signed", "Debt Deals Signed", signed, "first entered a signed stage",
        `Deals whose first-ever stage_enter into any signed stage (Final Credit Items, Terms Issued, In Due Diligence or Funded / Invoiced, any stored spelling) falls in the period, counting only entries logged while the deal was on the Active Pipeline and deals now on the Active or In Development pipeline; a deal whose first signed entry predates the period is excluded; ${TEST}; collapsed by company name keeping the earliest entry; $ (Dollars Signed) = deal value at the time of that entry. ${TZ}`),
      countTile("terms_issued", "Terms Issued", termsIssued, "entered Terms Issued",
        `First stage_enter per deal within the period into Terms Issued (any stored spelling) on the Active or In Development pipelines; ${TEST}; collapsed by company name keeping the earliest entry; $ = deal value at the time of entry. ${TZ}`),
      countTile("terms_signed", "Terms Signed", termsSigned, "entered In Due Diligence",
        `First stage_enter per deal within the period into In Due Diligence (any stored spelling) on the Active or In Development pipelines; ${TEST}; collapsed by company name keeping the earliest entry; $ = deal value at the time of entry. ${TZ}`),
      countTile("deals_closed", "Deals Closed", closed, "entered Funded / Invoiced",
        `First-ever stage_enter per deal across all history into Funded / Invoiced or Closed Won, counted only in the period of that first entry (any stored spelling) on the Active Pipeline only, plus Active Pipeline deals currently in those stages whose closing_date falls in the period but lack a history row; ${TEST}; collapsed by company name keeping the earliest entry; $ (Dollars Funded) = deal value at the time of entry. ${TZ}`),
      avgTile("average_deal_on_the_board", "Average Deal on the Board", avg(onBoard.dollarVolume, onBoard.count), "usd", "selected period · $ on the Board ÷ Deals on the Board",
        "Dollars on the Board ÷ Deals on the Board for the selected period (same deals as the Deals on the Board tile, including $0-value deals).",
        { numerator: onBoard.dollarVolume, denominator: onBoard.count }, "no_deals_on_board_in_period"),
      avgTile("average_deal_signed", "Average Deal Signed", avg(signed6.dollarVolume, signed6.count), "usd", `trailing 6 months (${six6})`,
        `Dollars Signed ÷ Debt Deals Signed over the trailing 6 calendar months, using the Debt Deals Signed calculation. ${anchorNote}`,
        { numerator: signed6.dollarVolume, denominator: signed6.count, window: six }, "no_signed_deals_in_trailing_6_months"),
      avgTile("average_revenue_per_deal_signed", "Average Revenue per Deal Signed", avg(rev12, signed12.count), "usd", `trailing 12 months (${ttm})`,
        `Sum of 5th Line Capital Advisors QuickBooks invoice totals (txn_date in the window) ÷ Debt Deals Signed over the same trailing 12 calendar months. ${anchorNote}`,
        { revenue: rev12, signed_deals: signed12.count, window: twelve }, "no_signed_deals_in_trailing_12_months"),
      avgTile("average_deal_closed", "Average Deal Closed", avg(closed6.dollarVolume, closed6.count), "usd", `trailing 6 months (${six6})`,
        `Deal value ÷ count of deals with their first-ever stage_enter across all history into Funded / Invoiced or Closed Won on the Active Pipeline over the trailing 6 calendar months (closing_date fallback, ${TEST}, collapsed by company name). ${anchorNote}`,
        { numerator: closed6.dollarVolume, denominator: closed6.count, window: six }, "no_closed_deals_in_trailing_6_months"),
      avgTile("average_revenue_per_deal_closed", "Average Revenue per Deal Closed", avg(rev12, closed12.count), "usd", `trailing 12 months (${ttm})`,
        `Sum of 5th Line Capital Advisors QuickBooks invoice totals ÷ count of deals with their first-ever stage_enter across all history into Funded / Invoiced or Closed Won on the Active Pipeline over the same trailing 12 calendar months. ${anchorNote}`,
        { revenue: rev12, closed_deals: closed12.count, window: twelve }, "no_closed_deals_in_trailing_12_months"),
      avgTile("revenue_per_deal_hour", "Revenue per Deal Hour", avg(rev12, hrs12), "usd_per_hour", `trailing 12 months (${ttm})`,
        `Sum of 5th Line Capital Advisors QuickBooks invoice totals ÷ hours in weekly_time_entries (week_start_date in the window) on non-test deals currently on the Active or In Development pipeline, over the same trailing 12 calendar months. ${anchorNote}`,
        { revenue: rev12, hours: hrs12, window: twelve }, "no_deal_hours_in_trailing_12_months"),
    ];

    // ---- Other Metrics section (same order as the page) ----
    for (const def of PIPELINE_CONVERSION_DEFS.filter((d) => OTHER_METRICS_CONVERSION_TITLES.has(d.title))) {
      const specKey = TTM_SPEC_KEY[def.denKey as keyof typeof TTM_SPEC_KEY];
      if (!specKey) throw new Error(`No TTM spec for conversion denominator ${def.denKey}`);
      const den = metric(specKey, twelve.startDate, twelve.endDate);
      const c = computeCohortConversion(den.deals, lifetime[def.numKey]);
      const numLabel = CONVERSION_STAGE_LABELS[def.numKey];
      const denLabel = CONVERSION_STAGE_LABELS[def.denKey];
      const reached = new Set(c.numDeals.map((d) => d.deal_id));
      tiles.push({
        section: "other-metrics", tile_key: conversionKey(def.title), tile_label: def.title,
        value: pct1(c.countRate), unit: "percent", subtitle: `trailing 12 months (${ttm})`,
        definition: `Of the deals that entered ${denLabel} in the trailing 12 calendar months (the ${denLabel === "Signed" ? "Debt Deals Signed" : "Submitted to Lenders / Lenders in Review"} stage-entry calculation), the share that have ever entered ${numLabel} on the Active Pipeline at any time; deal-count basis, the page's default (the $ toggle is returned in details). ${anchorNote}`,
        ...(c.countRate == null ? { no_data_reason: `no_deals_entered_${def.denKey}_in_trailing_12_months` } : {}),
        details: {
          numerator: c.numCount, denominator: c.denCount,
          numerator_label: `Entered ${denLabel} (TTM) and ever reached ${numLabel}`, denominator_label: `Entered ${denLabel} (TTM)`,
          dollar_basis: { numerator: c.numDollars, denominator: c.denDollars, percent: pct1(c.dollarRate) },
          window: twelve,
        },
        ...(inc ? (() => {
          const rows = den.deals.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, entered_denominator_at: d.entered_at, current_stage: d.current_stage, reached_numerator: reached.has(d.deal_id) }));
          return { rows: rows.slice(off, off + lim), rows_total: rows.length };
        })() : {}),
      });
    }
    tiles.push({
      section: "other-metrics", tile_key: "total_revenue_opportunity", tile_label: "Total Revenue Opportunity",
      value: tro.dollarVolume, unit: "usd", subtitle: `${tro.count} deals · current snapshot`,
      definition: "Sum of each deal's total fee (stored total fee, else deal value × success fee %) across deals currently on the Active Pipeline in Final Credit Items, Client Strategy Review, Write-Up Pending, Submitted to Lenders, Lenders in Review, Terms Issued or In Due Diligence, excluding closed-won / closed-lost / on-hold / archived statuses and test deals. It is a live snapshot, so every requested period returns the same value.",
      details: { deal_count: tro.count, period_dependent: false },
      ...(inc ? {
        rows: tro.deals.slice(off, off + lim).map((d) => ({ deal_id: d.deal_id, company: d.company, total_fee: d.value, current_stage: d.current_stage, retainer_fee: d.retainer_fee, milestone_fee: d.milestone_fee, closing_fee: d.closing_fee, projected_close_date: d.projected_close_date })),
        rows_total: tro.deals.length,
      } : {}),
    });
    const terms = restrictTerms(termsByPeriod[periodIndex], pred);
    const ts = summarizeTermsConversion(terms);
    const tw = termsWindows[periodIndex];
    const termsTz = `Trailing-12-month cohort window ${tw.startDate} 00:00:00 → ${tw.endDate} 23:59:59 ${TERMS_CONVERSION_TZ}, ending at the period's end month and capped at the current month (the dashboard uses the viewer's browser time zone).`;
    const termsWindow = { window_start: tw.startDate, window_end: tw.endDate, window: "trailing_12_months" };
    tiles.push({
      section: "other-metrics", tile_key: "terms_conversion_rate", tile_label: "Terms Conversion Rate",
      value: pct1(ts.rate), unit: "percent", subtitle: "TTM · equal-weight average of each deal’s terms conversion rate",
      definition: `Unweighted average of each deal’s funding sources at Term Sheets / Terms Issued or a later active stage ÷ its in-scope funding sources (On Deck and Excluded left out), for Active Pipeline deals that entered Submitted to Lenders or Lenders in Review within the trailing 12 months ending at the period. Deals with zero in-scope funding sources are excluded; deals with lenders but no terms count as 0%; test deals excluded. ${termsTz}`,
      ...(ts.rate == null ? { no_data_reason: terms.dealCount === 0 ? "no_deals_entered_lender_review_in_period" : "no_funding_sources_on_cohort_deals" } : {}),
      details: { aggregation: "unweighted_deal_average", ...termsWindow, numerator: ts.rateSum, denominator: ts.eligibleDealCount, total_terms_or_later: terms.numerator, total_in_scope_funding_sources: terms.denominator, cohort_deals: terms.dealCount, excluded_zero_lender_deals: ts.excludedDealCount, exact_value: ts.rate, display: ts.value },
      ...(inc ? { rows: terms.dealRates.slice(off, off + lim).map((d) => ({ deal_id: d.deal_id, company: d.company, terms_or_later: d.numerator, in_scope_funding_sources: d.denominator, conversion_rate: d.rate == null ? null : d.rate * 100, included_in_average: d.denominator > 0 })), rows_total: terms.dealRates.length } : {}),
    });
    tiles.push({
      section: "other-metrics", tile_key: "avg_term_sheets_per_deal", tile_label: "Avg. Term Sheets / Deal",
      value: ts.avgTermSheetsPerDeal == null ? null : Math.round(ts.avgTermSheetsPerDeal * 10) / 10, unit: "term_sheets_per_deal",
      subtitle: "TTM · equal-weight average of each eligible deal’s term-sheet count",
      definition: `Unweighted average of per-deal funding-source counts at Term Sheets / Terms Issued or later, for Active Pipeline deals that entered Submitted to Lenders or Lenders in Review within the trailing 12 months ending at the period. Uses the same eligible deals as Terms Conversion Rate: On Deck and Excluded lenders left out; zero-lender deals excluded; deals with lenders but no terms count as zero; test deals excluded. ${termsTz}`,
      ...(ts.avgTermSheetsPerDeal == null ? { no_data_reason: terms.dealCount === 0 ? "no_deals_entered_lender_review_in_period" : "no_funding_sources_on_cohort_deals" } : {}),
      details: { aggregation: "unweighted_deal_average", ...termsWindow, numerator: ts.termSheetSum, denominator: ts.eligibleDealCount, cohort_deals: terms.dealCount, excluded_zero_lender_deals: ts.excludedDealCount, exact_value: ts.avgTermSheetsPerDeal, display: ts.avgValue },
      ...(inc ? { rows: terms.dealRates.slice(off, off + lim).map(d => ({ deal_id: d.deal_id, company: d.company, terms_or_later: d.numerator, in_scope_funding_sources: d.denominator, included_in_average: d.denominator > 0 })), rows_total: terms.dealRates.length } : {}),
    });
    return tiles;
  };

  const build = (w: DebtWindow, i: number, pred: Pred, incRows: boolean): Tile[] =>
    sourceFilter ? sourcedViaDebtTiles(w, metricFor(pred), sourceFilter, incRows, off, lim) : mainTiles(w, i, pred, incRows);
  const scope = dealType && (dealType.filter || dealType.breakdown) ? dealType : null;
  if (!scope) return windows.map((w, i) => ({ period: w.p.period, start: w.p.start, end: w.p.end, tiles: build(w, i, null, inc) }));

  // ---- Deal Type filter / breakdown: same tiles, narrowed to matching deals ----
  const typesByDeal = await fetchDealTypesByDealId(sb, [
    ...Object.values(rowsBy).flatMap((rows) => rows.map((r) => String(r.deal_id))),
    ...(firm ? [...firm.termsByPeriod.flatMap((t) => t.dealRates.map((d) => d.deal_id)), ...firm.tro.deals.map((d) => String(d.deal_id))] : []),
  ], scope.types);
  const unsupported = new Set(DEAL_TYPE_UNSUPPORTED_DEBT_TILES);
  const basePred = scope.filter ? dealTypePredicate(typesByDeal, scope.filter, scope.match) : null;
  const breakdownKeys = dealTypeBreakdownKeys(scope.types);
  const filterNote = scope.filter
    ? `Only deals whose ${scope.match === "primary" ? "first (primary) Deal Type" : "Deal Types include"} ${scope.filter.map((v) => `"${v}"`).join(" or ")}${scope.filter.includes(NO_DEAL_TYPE) ? ' ("(none)" = no valid workspace Deal Type)' : ""}; the deal's current Deal Type is used and applied to the tile's deals after its usual de-duplication.`
    : "";
  return windows.map((w, i) => {
    let tiles = build(w, i, basePred, inc);
    if (basePred) {
      tiles = tiles.filter((t) => !unsupported.has(t.tile_key)).map((t) => ({
        ...t, definition: `${t.definition} ${filterNote}`, details: { ...t.details, deal_type_filter: { values: scope.filter, match: scope.match } },
      }));
    }
    if (scope.breakdown) {
      const perType = breakdownKeys.map((k) => ({
        k, byKey: new Map(build(w, i, dealTypePredicate(typesByDeal, [k.key], scope.match), false).map((t) => [t.tile_key, t])),
      }));
      tiles = tiles.map((t) => (unsupported.has(t.tile_key) ? t : {
        ...t, details: { ...t.details, by_deal_type: Object.fromEntries(perType.map(({ k, byKey }) => [k.key, breakdownEntry(k.label, byKey.get(t.tile_key))])) },
      }));
    }
    if (inc) {
      tiles = tiles.map((t) => (t.rows ? {
        ...t, rows: t.rows.map((r) => {
          const id = (r as { deal_id?: string } | null)?.deal_id;
          return id ? { ...(r as Record<string, unknown>), deal_type: typesByDeal.get(String(id)) ?? [] } : r;
        }),
      } : t));
    }
    return { period: w.p.period, start: w.p.start, end: w.p.end, tiles };
  });
}

function drillRows(deals: StageMetric["deals"], inc: boolean, off: number, lim: number) {
  const rows = deals.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, stage_entered: d.to_stage, entered_at: d.entered_at, current_stage: d.current_stage }));
  return inc ? { rows: rows.slice(off, off + lim), rows_total: rows.length } : {};
}

type DebtWindow = { p: ResolvedPeriod; anchor: string; six: { startDate: string; endDate: string }; twelve: { startDate: string; endDate: string } };

/** Debt Advisory deal tiles for one period, restricted to deals with the requested Sourced Via tag (rows already filtered). */
function sourcedViaDebtTiles({ p, anchor, six }: DebtWindow, metric: MetricFn, filter: SourcedViaFilter, inc: boolean, off: number, lim: number): Tile[] {
  const label = filter.values.join(" / ");
  const note = `Only deals whose Sourced Via is ${filter.match === "starts_with" ? "or starts with " : ""}${filter.values.map((v) => `"${v}"`).join(" or ")} (case-insensitive); the deal's current tag is used.`;
  const drill = (deals: StageMetric["deals"]) => drillRows(deals, inc, off, lim);
  const avg = (num: number, den: number) => (den > 0 ? num / den : null);
  {
    const count = (key: string, tileLabel: string, m: ReturnType<typeof metric>, subtitle: string, definition: string): Tile => ({
      section: "sales", tile_key: key, tile_label: tileLabel, value: m.count, unit: "count",
      subtitle: `${subtitle} · ${label} · $${Math.round(m.dollarVolume).toLocaleString("en-US")}`,
      definition: `${definition} ${note} ${TZ}`, details: { dollars: m.dollarVolume, sourced_via: describeSourcedVia(filter) }, ...drill(m.deals),
    });
    const average = (key: string, tileLabel: string, m: ReturnType<typeof metric>, subtitle: string, definition: string, reason: string, extra: Record<string, unknown> = {}): Tile => {
      const v = avg(m.dollarVolume, m.count);
      return { section: "sales", tile_key: key, tile_label: tileLabel, value: v, unit: "usd", subtitle: `${subtitle} · ${label}`,
        definition: `${definition} ${note}`, details: { numerator: m.dollarVolume, denominator: m.count, sourced_via: describeSourcedVia(filter), ...extra },
        ...(v == null ? { no_data_reason: reason } : {}) };
    };
    const onBoard = metric("onBoard", p.start, p.end);
    const anchorNote = `Rolling windows end at the last day of the period's end month, capped at the current month (${anchor}).`;
    const tiles: Tile[] = [
      count("deals_on_the_board", "Deals on the Board", onBoard, "entered NDA / Needs List Sent",
        "Same calculation as the Deals on the Board tile (first entry into NDA / Needs List Sent logged on the Active Pipeline, John Moffitt exclusions, test deals excluded, collapsed by company per calendar year); $ = Dollars on the Board at the time of entry."),
      count("proposals_issued", "Proposals Issued", metric("proposals", p.start, p.end), "entered Proposal Issued", "Same calculation as the Proposals Issued tile."),
      count("debt_deals_signed", "Debt Deals Signed", metric("signed", p.start, p.end), "first entered a signed stage", "Same calculation as the Debt Deals Signed tile; $ = Dollars Signed."),
      count("terms_issued", "Terms Issued", metric("termsIssued", p.start, p.end), "entered Terms Issued", "Same calculation as the Terms Issued tile."),
      count("terms_signed", "Terms Signed", metric("termsSigned", p.start, p.end), "entered In Due Diligence", "Same calculation as the Terms Signed tile."),
      count("deals_closed", "Deals Closed", metric("closedOnly", p.start, p.end), "entered Funded / Invoiced", "Same calculation as the Deals Closed tile; $ = Dollars Funded."),
      average("average_deal_on_the_board", "Average Deal on the Board", onBoard, "selected period · $ on the Board ÷ Deals on the Board",
        "Dollars on the Board ÷ Deals on the Board for the selected period.", "no_deals_on_board_in_period"),
      average("average_deal_signed", "Average Deal Signed", metric("signed", six.startDate, six.endDate), "trailing 6 months",
        `Dollars Signed ÷ Debt Deals Signed over the trailing 6 calendar months. ${anchorNote}`, "no_signed_deals_in_trailing_6_months", { window: six }),
      average("average_deal_closed", "Average Deal Closed", metric("closedAny", six.startDate, six.endDate), "trailing 6 months",
        `Deal value ÷ deals entering Funded / Invoiced or Closed Won on the Active Pipeline over the trailing 6 calendar months. ${anchorNote}`, "no_closed_deals_in_trailing_6_months", { window: six }),
    ];
    return tiles;
  }
}
