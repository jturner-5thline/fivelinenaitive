import { describe, it, expect } from "vitest";
import {
  buildStageLabelMaps, computeDealSentAt, countActiveLenders, fetchLenderIntelligenceData, selectLenderIntelligenceRows,
} from "../../dashboardTiles/lenderIntelligence";
import { computeCohortConversion, OTHER_METRICS_CONVERSION_TITLES, PIPELINE_CONVERSION_DEFS } from "../../dashboardTiles/debtConversion";
import { loadTermsConversion, summarizeTermsConversion, termsConversionTtmWindow } from "../../dashboardTiles/termsConversion";
import { lenderIntelligenceTiles } from "../lenderIntelligenceTiles";
import { debtAdvisoryTiles } from "../debtAdvisoryTiles";
import { resolveCustom, resolvePeriod } from "../dashboardPeriods";

/** Read-only fake client: every query resolves to the rows registered for its table; rpc calls are recorded. */
function fakeSb(tables: Record<string, unknown[]>, rpcRows: Record<string, unknown[]> = {}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const writes: string[] = [];
  const builder = (table: string) => {
    let ranged: [number, number] | null = null;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gte", "lte", "lt", "gt", "order", "limit", "ilike", "not", "is", "or", "neq", "filter", "maybeSingle"]) b[m] = () => b;
    for (const m of ["insert", "update", "upsert", "delete"]) b[m] = () => { writes.push(`${m}:${table}`); return b; };
    b.range = (a: number, z: number) => { ranged = [a, z]; return b; };
    b.then = (resolve: (v: unknown) => unknown) => {
      const rows = tables[table] ?? [];
      return Promise.resolve(resolve({ data: ranged ? rows.slice(ranged[0], ranged[1] + 1) : rows, error: null }));
    };
    return b;
  };
  const sb = {
    from: (t: string) => builder(t),
    rpc: (fn: string, args: Record<string, unknown>) => { rpcCalls.push({ fn, args }); return Promise.resolve({ data: rpcRows[fn] ?? [], error: null }); },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { sb: sb as any, rpcCalls, writes };
}

const maps = buildStageLabelMaps([]);
const sentAt = (iso: string) => new Date(iso).getTime();

describe("Lender Intelligence → Active Lenders", () => {
  const dealMap = new Map([
    ["d1", { company: "Alpha", company_id: "c" }],
    ["d2", { company: "Beta", company_id: "c" }],
    ["d3", { company: "Gamma", company_id: "c" }],
  ]);
  const dealSentAt = new Map([["d1", sentAt("2026-07-10T15:00:00Z")], ["d2", sentAt("2026-08-20T15:00:00Z")], ["d3", sentAt("2026-11-05T15:00:00Z")]]);
  const dealLenders = [
    { deal_id: "d1", name: "Acme Capital", stage: "Submitted", excluded_at: null },
    { deal_id: "d2", name: " acme capital ", stage: "Terms Issued", excluded_at: null },
    { deal_id: "d3", name: "Acme Capital", stage: "In Review", excluded_at: null },
    { deal_id: "d1", name: "Bravo Bank", stage: "On Deck", excluded_at: null },
    { deal_id: "d2", name: "Charlie Credit", stage: "Submitted", excluded_at: "2026-08-21T00:00:00Z" },
    { deal_id: "d3", name: "Delta Lending", stage: "Passed", excluded_at: null },
  ];
  const count = (start: string, end: string) => countActiveLenders(selectLenderIntelligenceRows({
    dealLenders, dealMap, dealSentAt, startMs: sentAt(start), endMs: sentAt(end), maps,
  })).count;

  it("counts a half-year once per funding source, not the sum of its months", () => {
    const months = [["2026-07-01T00:00:00Z", "2026-08-01T00:00:00Z"], ["2026-08-01T00:00:00Z", "2026-09-01T00:00:00Z"], ["2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"]];
    const summed = months.reduce((s, [a, b]) => s + count(a, b), 0);
    expect(summed).toBe(4); // Acme counted in three months + Delta
    expect(count("2026-07-01T00:00:00Z", "2027-01-01T00:00:00Z")).toBe(2); // Acme + Delta, once each
  });

  it("leaves out On Deck lenders, lenders excluded from the deal and deals sent outside the period", () => {
    expect(count("2026-08-01T00:00:00Z", "2026-09-01T00:00:00Z")).toBe(1); // Charlie excluded
    expect(count("2026-07-01T00:00:00Z", "2026-08-01T00:00:00Z")).toBe(1); // Bravo On Deck
    expect(count("2026-01-01T00:00:00Z", "2026-07-01T00:00:00Z")).toBe(0);
  });

  it("dates a deal by its first Lenders in Review entry, falling back to Terms Issued", () => {
    const sent = computeDealSentAt([
      { deal_id: "a", to_stage: "lenders-in-review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-05-02T00:00:00Z" },
      { deal_id: "a", to_stage: "Lenders in Review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-04-02T00:00:00Z" },
      { deal_id: "a", to_stage: "terms-issued", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-03-01T00:00:00Z" },
      { deal_id: "b", to_stage: "terms-issued", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-06-01T00:00:00Z" },
      { deal_id: "c", to_stage: "Initial Lender Review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-06-01T00:00:00Z" },
    ], new Map(), maps);
    expect(sent.get("a")).toBe(sentAt("2026-04-02T00:00:00Z"));
    expect(sent.get("b")).toBe(sentAt("2026-06-01T00:00:00Z"));
    expect(sent.has("c")).toBe(false);
  });
});

describe("Lender Intelligence data load", () => {
  it("reads every funding-source and deal row past the 1,000-row page limit", async () => {
    const dealLenders = Array.from({ length: 2500 }, (_, i) => ({ id: String(i), deal_id: `d${i}`, name: `L${i}`, stage: "Submitted", excluded_at: null }));
    const deals = Array.from({ length: 1821 }, (_, i) => ({ id: `d${i}`, company: `Co ${i}`, company_id: "c" }));
    const { sb } = fakeSb({ deal_lenders: dealLenders, deals, lender_stage_configs: [], deal_stage_history: [] });
    const data = await fetchLenderIntelligenceData(sb);
    expect(data.dealLenders).toHaveLength(2500);
    expect(data.deals).toHaveLength(1821);
  });
});

describe("lender-intelligence connector tiles", () => {
  const tables = {
    deals: [{ id: "d1", company: "Alpha", company_id: "c" }, { id: "d2", company: "Beta", company_id: "c" }, { id: "t1", company: "Test Co", company_id: "c" }],
    deal_lenders: [
      { id: "1", deal_id: "d1", name: "Acme Capital", stage: "Submitted", excluded_at: null },
      { id: "2", deal_id: "d2", name: "Acme Capital", stage: "Submitted", excluded_at: null },
      { id: "3", deal_id: "t1", name: "Zulu Fund", stage: "Submitted", excluded_at: null },
    ],
    lender_stage_configs: [],
    deal_stage_history: [
      { deal_id: "d1", to_stage: "lenders-in-review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-07-15T15:00:00Z" },
      { deal_id: "d2", to_stage: "lenders-in-review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-10-15T15:00:00Z" },
      { deal_id: "t1", to_stage: "lenders-in-review", to_stage_label_raw: null, unresolved_stage_label: null, changed_at: "2026-10-15T15:00:00Z" },
    ],
  };
  const qualified = [{ lender_id: "L1", lender_name: "Acme Capital", relationship_owners: null, trigger_kind: "created", trigger_at: "2026-07-01T00:00:00Z", deal_id: "d1", deal_company: "Alpha", deal_added_at: "2026-07-05T00:00:00Z", delta_seconds: 1 }];

  it("returns one de-duplicated Active Lenders count for a custom half-year and New Qualified Lenders from the dashboard's server calculation", async () => {
    const { sb, rpcCalls, writes } = fakeSb(tables, { get_new_qualified_lenders: qualified });
    const [out] = await lenderIntelligenceTiles(sb, "company-1", [resolveCustom("2026-07-01", "2026-12-31")], false, 0, 100);
    const active = out.tiles.find((t) => t.tile_key === "active_lenders")!;
    const nql = out.tiles.find((t) => t.tile_key === "new_qualified_lenders")!;
    expect(active).toMatchObject({ tile_label: "Active Lenders", value: 1, unit: "count", section: "kpis" });
    expect(nql).toMatchObject({ tile_label: "New Qualified Lenders", value: 1, unit: "count", section: "kpis" });
    expect(rpcCalls).toEqual([
      { fn: "get_new_qualified_lenders", args: { p_tenant_id: "company-1", p_start: "2026-07-01T05:00:00.000Z", p_end: "2027-01-01T05:59:59.999Z" } },
      { fn: "lender_responsiveness_period", args: { p_company_id: "company-1", p_from: "2026-07-01", p_to: "2026-12-31" } },
    ]);
    expect(out.tiles.filter((t) => ["avg_lender_response_time", "lender_reply_rate"].includes(t.tile_key)).map((t) => [t.value, t.no_data_reason]))
      .toEqual([[null, "no_lender_emails_recorded_in_period"], [null, "no_lender_emails_recorded_in_period"]]);
    expect(writes).toEqual([]);
  });

  it("supports month and quarter periods and explains an empty value", async () => {
    const { sb } = fakeSb(tables);
    const out = await lenderIntelligenceTiles(sb, "company-1", [resolvePeriod("2026-07"), resolvePeriod("2026-Q4"), resolvePeriod("2026-09")], false, 0, 100);
    expect(out.map((p) => p.tiles.find((t) => t.tile_key === "active_lenders")!.value)).toEqual([1, 1, 0]);
    expect(out[2].tiles.find((t) => t.tile_key === "active_lenders")!.no_data_reason).toBeTruthy();
    expect(out[2].tiles.find((t) => t.tile_key === "new_qualified_lenders")!.no_data_reason).toBeTruthy();
  });
});

describe("Debt Advisory → Other Metrics", () => {
  it("keeps the five Other Metrics conversion cards in page order", () => {
    expect(PIPELINE_CONVERSION_DEFS.filter((d) => OTHER_METRICS_CONVERSION_TITLES.has(d.title)).map((d) => d.title)).toEqual([
      "Signed to Submission", "Signed to Terms Issued", "Signed to Terms Signed", "Submission to Terms Signed", "Submission to Closed",
    ]);
  });

  it("converts the TTM denominator cohort by whether each deal ever reached the numerator stage", () => {
    const c = computeCohortConversion([{ deal_id: "a", value: 100 }, { deal_id: "b", value: 300 }, { deal_id: "c", value: 0 }], new Set(["b", "z"]));
    expect(c).toMatchObject({ numCount: 1, denCount: 3, numDollars: 300, denDollars: 400 });
    expect(c.countRate).toBeCloseTo(1 / 3);
    expect(c.dollarRate).toBeCloseTo(0.75);
  });

  it("both metrics average eligible deals using the existing lender classifications", async () => {
    const { sb } = fakeSb({
      deal_stage_history: [{ deal_id: "d1", changed_at: "2026-08-01T00:00:00Z" }, { deal_id: "d2", changed_at: "2026-08-03T00:00:00Z" }, { deal_id: "t", changed_at: "2026-08-03T00:00:00Z" }],
      deals: [{ id: "d1", company: "Alpha", company_id: null, value: 1, manager: null, pipeline_id: "p" }, { id: "d2", company: "Beta", company_id: null, value: 1, manager: null, pipeline_id: "p" }, { id: "t", company: "Test Co", company_id: null, value: 1, manager: null, pipeline_id: "p" }],
      lender_stage_configs: [],
      deal_lenders: [
        { id: "1", deal_id: "d1", name: "A", stage: "Terms Issued", tracking_status: null },
        { id: "2", deal_id: "d1", name: "B", stage: "In Due Diligence", tracking_status: null },
        { id: "3", deal_id: "d1", name: "C", stage: "Submitted", tracking_status: null },
        { id: "4", deal_id: "d2", name: "D", stage: "Passed", tracking_status: "passed" },
        { id: "5", deal_id: "d2", name: "E", stage: "On Deck", tracking_status: null },
        { id: "6", deal_id: "d2", name: "F", stage: "Term Sheet", tracking_status: "excluded" },
      ],
    });
    const d = await loadTermsConversion(sb, "2026-07-01T05:00:00.000Z", "2026-12-31T23:59:59.000Z", true);
    expect(d).toMatchObject({ numerator: 2, denominator: 4, dealCount: 2 });
    const s = summarizeTermsConversion(d);
    expect(s.value).toBe("33.3%");
    expect(s.avgValue).toBe("1.0");
    expect(summarizeTermsConversion({ numerator: 0, denominator: 0, dealCount: 0, dealRates: [] })).toMatchObject({ rate: null, avgTermSheetsPerDeal: null });
  });


  it("averages 1/15 and 1/3 as 20%, not the pooled 11.1%, in both shared calculation and MCP", async () => {
    const tables = {
      deal_stage_history: ["a", "b"].map(deal_id => ({ deal_id, changed_at: "2026-08-01T00:00:00Z" })),
      deals: ["a", "b"].map(id => ({ id, company: `Deal ${id}`, company_id: null })),
      lender_stage_configs: [],
      deal_lenders: [15, 3].flatMap((count, i) => Array.from({ length: count }, (_, j) => ({
        id: `${i}-${j}`, deal_id: i === 0 ? "a" : "b", name: `Lender ${j}`, stage: j === 0 ? "Terms Issued" : "Submitted",
      }))),
    };
    const { sb, writes } = fakeSb(tables);
    const data = await loadTermsConversion(sb, "2026-08-01", "2026-08-31", true);
    expect(data).toMatchObject({ numerator: 2, denominator: 18 });
    expect(summarizeTermsConversion(data)).toMatchObject({ value: "20.0%", eligibleDealCount: 2 });
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-08")], true, 0, 100, new Date("2026-12-03"));
    const tile = out.tiles.find(t => t.tile_key === "terms_conversion_rate");
    expect(tile?.value).toBe(20);
    expect(tile?.details).toMatchObject({ aggregation: "unweighted_deal_average", denominator: 2, total_terms_or_later: 2, total_in_scope_funding_sources: 18 });
    expect(tile?.rows).toHaveLength(2);
    expect(writes).toEqual([]);
  });

  it("uses the trailing 12 months ending at the selected period, capped at the current month", async () => {
    const now = new Date("2026-12-03T00:00:00Z");
    expect(termsConversionTtmWindow("2026-11-30", now)).toEqual({ startDate: "2025-12-01", endDate: "2026-11-30", label: "TTM Dec 2025 – Nov 2026" });
    // A quarter anchors on its last month; a month and the quarter ending in it share one window.
    expect(termsConversionTtmWindow("2026-09-30", now)).toMatchObject({ startDate: "2025-10-01", endDate: "2026-09-30" });
    // Future or missing period ends never project past the current month.
    expect(termsConversionTtmWindow("2027-03-31", now)).toMatchObject({ startDate: "2026-01-01", endDate: "2026-12-31" });
    expect(termsConversionTtmWindow(null, now)).toMatchObject({ startDate: "2026-01-01", endDate: "2026-12-31" });
    expect(termsConversionTtmWindow("2024-02-29", now)).toMatchObject({ startDate: "2023-03-01", endDate: "2024-02-29" });

    const bounds: Array<[string, string]> = [];
    const { sb } = fakeSb({});
    const from = sb.from;
    sb.from = (t: string) => {
      const b = from(t);
      if (t === "deal_stage_history") for (const m of ["gte", "lte"]) b[m] = (col: string, v: string) => { if (col === "changed_at") bounds.push([m, v]); return b; };
      return b;
    };
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], false, 0, 100, now);
    // Chicago day boundaries: Dec 1 2025 00:00 CST → Nov 30 2026 23:59:59 CST.
    expect(bounds).toContainEqual(["gte", "2025-12-01T06:00:00.000Z"]);
    expect(bounds).toContainEqual(["lte", "2026-12-01T05:59:59.000Z"]);
    for (const key of ["terms_conversion_rate", "avg_term_sheets_per_deal"]) {
      const tile = out.tiles.find((t) => t.tile_key === key)!;
      expect(tile.details).toMatchObject({ window: "trailing_12_months", window_start: "2025-12-01", window_end: "2026-11-30" });
      expect(tile.definition).toContain("trailing 12 months");
    }
  });

  it("excludes zero-lender deals and retains zero-term-sheet deals at 0%", () => {
    const s = summarizeTermsConversion({ numerator: 1, denominator: 4, dealCount: 3, dealRates: [
      { deal_id: "a", company: "A", numerator: 1, denominator: 3, rate: 1 / 3 },
      { deal_id: "b", company: "B", numerator: 0, denominator: 1, rate: 0 },
      { deal_id: "c", company: "C", numerator: 0, denominator: 0, rate: null },
    ] });
    expect(s.rate).toBeCloseTo(1 / 6);
    expect(s.eligibleDealCount).toBe(2);
    expect(s.excludedDealCount).toBe(1);
    expect(s.avgTermSheetsPerDeal).toBeCloseTo(0.5);
  });

  it("returns no rate when all cohort deals have zero eligible lenders", () => {
    expect(summarizeTermsConversion({ numerator: 0, denominator: 0, dealCount: 1, dealRates: [
      { deal_id: "a", company: "A", numerator: 0, denominator: 0, rate: null },
    ] })).toMatchObject({ rate: null, eligibleDealCount: 0, excludedDealCount: 1, avgTermSheetsPerDeal: null, avgValue: "—" });
  });

  it("averages counts equally and exposes the same eligible denominator and rows in MCP", async () => {
    const { sb, writes } = fakeSb({
      deal_stage_history: ["a", "b", "c", "d"].map(deal_id => ({ deal_id, changed_at: "2026-08-01T00:00:00Z" })),
      deals: ["a", "b", "c", "d"].map(id => ({ id, company: `Deal ${id}`, company_id: null })),
      lender_stage_configs: [],
      deal_lenders: [15, 3, 1, 0].flatMap((count, i) => Array.from({ length: count }, (_, j) => ({
        id: `${i}-${j}`, deal_id: ["a", "b", "c", "d"][i], name: `Lender ${j}`,
        stage: i < 2 && j < (i === 0 ? 3 : 1) ? "Terms Issued" : "Submitted",
      }))),
    });
    const data = await loadTermsConversion(sb, "2026-08-01", "2026-08-31", true);
    expect(summarizeTermsConversion(data).avgTermSheetsPerDeal).toBeCloseTo((3 + 1 + 0) / 3);
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-08")], true, 1, 2, new Date("2026-12-03"));
    const average = out.tiles.find(t => t.tile_key === "avg_term_sheets_per_deal");
    const conversion = out.tiles.find(t => t.tile_key === "terms_conversion_rate");
    expect(average?.value).toBe(1.3);
    expect(average?.details).toMatchObject({ numerator: 4, denominator: 3, cohort_deals: 4, excluded_zero_lender_deals: 1 });
    expect(average?.details?.denominator).toBe(conversion?.details?.denominator);
    expect(average?.rows_total).toBe(4);
    expect(average?.rows).toEqual([
      { deal_id: "b", company: "Deal b", terms_or_later: 1, in_scope_funding_sources: 3, included_in_average: true },
      { deal_id: "c", company: "Deal c", terms_or_later: 0, in_scope_funding_sources: 1, included_in_average: true },
    ]);
    expect(writes).toEqual([]);
  });

  it("returns every Other Metrics tile with its section, label, unit and an empty-data reason", async () => {
    const { sb, writes } = fakeSb({});
    const [out] = await debtAdvisoryTiles(sb, [resolveCustom("2026-07-01", "2026-12-31")], false, 0, 100, new Date("2026-12-02T00:00:00Z"));
    const other = out.tiles.filter((t) => t.section === "other-metrics");
    expect(other.map((t) => t.tile_label)).toEqual([
      "Signed to Submission", "Signed to Terms Issued", "Signed to Terms Signed", "Submission to Terms Signed", "Submission to Closed",
      "Total Revenue Opportunity", "Terms Conversion Rate", "Avg. Term Sheets / Deal",
    ]);
    expect(out.tiles.every((t) => t.section === "sales" || t.section === "other-metrics")).toBe(true);
    const terms = other.find((t) => t.tile_key === "terms_conversion_rate")!;
    expect(terms).toMatchObject({ value: null, unit: "percent", details: { numerator: 0, denominator: 0 } });
    expect(terms.no_data_reason).toBeTruthy();
    expect(other.find((t) => t.tile_key === "avg_term_sheets_per_deal")!).toMatchObject({ value: null, details: { numerator: 0, denominator: 0 } });
    for (const t of other) expect(t.definition.length).toBeGreaterThan(20);
    expect(writes).toEqual([]);
  });
});
