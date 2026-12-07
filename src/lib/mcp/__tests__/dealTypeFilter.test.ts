import { describe, it, expect } from "vitest";
import { DEFAULT_DEAL_TYPES } from "../../deals/dealOptions";
import { NO_DEAL_TYPE, dealTypeKeys, matchesDealType, parseDealTypeInput, parseStoredDealTypes, type DealTypeScope } from "../dealTypeFilter";
import { DEAL_TYPE_UNSUPPORTED_DEBT_TILES, debtAdvisoryTiles } from "../debtAdvisoryTiles";
import { avgNewDealOnBoard } from "../avgNewDealOnBoard";
import { DEBT_ACTIVE_PIPELINE_ID } from "../../dashboardTiles/debtStageEntry";
import { resolvePeriod } from "../dashboardPeriods";

const TYPES = DEFAULT_DEAL_TYPES;
const NOW = new Date("2026-12-02T00:00:00Z");

/** Read-only fake client: every query resolves to the rows registered for its table. */
function fakeSb(tables: Record<string, unknown[]>) {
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sb: any = { from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: [], error: null }) };
  return { sb, writes };
}

const scope = (filter: string[] | null, match: "any" | "primary" = "any", breakdown = false): DealTypeScope => ({ types: TYPES, filter, match, breakdown });

describe("Deal Type parsing", () => {
  it("reads the stored JSON array of ids in order", () => {
    expect(parseStoredDealTypes('["growth-capital","refinancing"]', TYPES)).toEqual(["growth-capital", "refinancing"]);
  });

  it("accepts an older free-text label that is a workspace Deal Type", () => {
    expect(parseStoredDealTypes("Growth Capital", TYPES)).toEqual(["growth-capital"]);
  });

  it("treats empty, null, an empty array and unknown free text or ids as no deal type", () => {
    for (const raw of [null, "", "[]", "Working Capital", '["bcc-project"]']) expect(parseStoredDealTypes(raw, TYPES)).toEqual([]);
    expect(dealTypeKeys([], "any")).toEqual([NO_DEAL_TYPE]);
  });

  it("accepts an id or a label in any case, and (none); rejects unknown values", () => {
    expect(parseDealTypeInput("ABL", TYPES).filter).toEqual(["abl"]);
    expect(parseDealTypeInput(["growth capital", "refinancing", "(none)"], TYPES).filter).toEqual(["growth-capital", "refinancing", NO_DEAL_TYPE]);
    expect(parseDealTypeInput("mezzanine", TYPES).error).toContain("Unknown deal_type");
    expect(parseDealTypeInput(undefined, TYPES)).toEqual({ filter: null });
  });

  it('"any" matches every type on the deal; "primary" only the first', () => {
    const ids = ["growth-capital", "refinancing"];
    expect(matchesDealType(ids, ["refinancing"], "any")).toBe(true);
    expect(matchesDealType(ids, ["refinancing"], "primary")).toBe(false);
    expect(matchesDealType(ids, ["growth-capital"], "primary")).toBe(true);
  });
});

describe("Debt Advisory tiles by Deal Type", () => {
  const entry = (deal_id: string, company: string, value: number, changed_at: string) => ({
    deal_id, changed_at, to_stage: "NDA/Needs List Sent", to_stage_id: null, from_stage_id: null, changed_by: null,
    pipeline_id: DEBT_ACTIVE_PIPELINE_ID,
    deals: { company, value, manager: null, stage: "ndaneeds-list-sent", pipeline_id: DEBT_ACTIVE_PIPELINE_ID, status: "active", mrr: 0, deal_owner: "James Turner" },
  });
  const lender = (id: string, deal_id: string, stage: string) => ({ id, deal_id, name: id, stage, tracking_status: null });
  const tables = {
    deal_stage_history: [
      entry("d1", "Alpha Co", 2_000_000, "2026-11-03T15:00:00Z"),
      entry("d2", "Beta Co", 5_000_000, "2026-11-10T15:00:00Z"),
      entry("d3", "Gamma Co", 1_000_000, "2026-11-20T15:00:00Z"),
      entry("d5", "Epsilon Co", 4_000_000, "2026-11-21T15:00:00Z"),
      entry("d4", "Delta Co", 9_000_000, "2026-10-20T15:00:00Z"),
    ],
    deals: [
      { id: "d1", company: "Alpha Co", sourced_via: "Inbound", deal_type: '["growth-capital","refinancing"]' },
      { id: "d2", company: "Beta Co", sourced_via: "Referral", deal_type: '["abl"]' },
      { id: "d3", company: "Gamma Co", sourced_via: "Inbound", deal_type: null },
      { id: "d5", company: "Epsilon Co", sourced_via: "Inbound", deal_type: "Working Capital" },
      { id: "d4", company: "Delta Co", sourced_via: "Inbound", deal_type: '["refinancing"]' },
    ],
    // d1: 1 of 2 funding sources at terms; d2: 1 of 1; d5: 0 of 1; d3 and d4 have none.
    deal_lenders: [lender("l1", "d1", "Term Sheet"), lender("l2", "d1", "Submitted"), lender("l3", "d2", "Term Sheet"), lender("l4", "d5", "Submitted")],
    lender_stage_configs: [],
  };
  const run = (dealType: DealTypeScope | null, inc = false, sourced: Parameters<typeof debtAdvisoryTiles>[6] = null) =>
    debtAdvisoryTiles(fakeSb(tables).sb, [resolvePeriod("2026-11")], inc, 0, 100, NOW, sourced, dealType);
  const tile = (out: Awaited<ReturnType<typeof run>>, key: string) => out[0].tiles.find((t) => t.tile_key === key)!;

  it("restricts Deals and Dollars on the Board to the requested deal type", async () => {
    const out = await run(scope(["refinancing"]), true);
    expect(tile(out, "deals_on_the_board").value).toBe(1);
    expect(tile(out, "deals_on_the_board").details).toMatchObject({ dollars: 2_000_000 });
    expect(tile(out, "average_deal_on_the_board").value).toBe(2_000_000);
    expect(tile(out, "deals_on_the_board").rows).toEqual([expect.objectContaining({ deal_id: "d1", deal_type: ["growth-capital", "refinancing"] })]);
  });

  it('"(none)" counts deals with no type or free text that is not a workspace Deal Type', async () => {
    const out = await run(scope([NO_DEAL_TYPE]));
    expect(tile(out, "deals_on_the_board").value).toBe(2);
    expect(tile(out, "deals_on_the_board").details).toMatchObject({ dollars: 5_000_000 });
  });

  it("omits firm-level tiles when filtered and keeps them when only a breakdown is requested", async () => {
    const filtered = (await run(scope(["abl"])))[0].tiles.map((t) => t.tile_key);
    for (const key of DEAL_TYPE_UNSUPPORTED_DEBT_TILES) expect(filtered).not.toContain(key);
    const broken = (await run(scope(null, "any", true)))[0].tiles;
    for (const key of DEAL_TYPE_UNSUPPORTED_DEBT_TILES) expect(broken.find((t) => t.tile_key === key)?.details).not.toHaveProperty("by_deal_type");
  });

  it("a ratio tile with no matching deals returns null with a reason, not 0", async () => {
    const out = await run(scope(["micro-debt"]));
    for (const key of ["average_deal_on_the_board", "terms_conversion_rate", "avg_term_sheets_per_deal"]) {
      expect(tile(out, key).value).toBeNull();
      expect(tile(out, key).no_data_reason).toBeTruthy();
    }
    expect(tile(out, "deals_on_the_board").value).toBe(0);
  });

  it("filters the terms conversion cohort deal by deal", async () => {
    const all = tile(await run(null), "terms_conversion_rate");
    expect(all.value).toBe(50); // (1/2 + 1/1 + 0/1) / 3
    expect(all.details).toMatchObject({ cohort_deals: 5, excluded_zero_lender_deals: 2, total_terms_or_later: 2, total_in_scope_funding_sources: 4 });
    const abl = await run(scope(["abl"]));
    expect(tile(abl, "terms_conversion_rate").value).toBe(100);
    expect(tile(abl, "terms_conversion_rate").details).toMatchObject({ cohort_deals: 1, excluded_zero_lender_deals: 0, total_terms_or_later: 1, total_in_scope_funding_sources: 1 });
    expect(tile(abl, "avg_term_sheets_per_deal").value).toBe(1);
  });

  it("breakdown keeps the normal value and lists every deal type, zeros included", async () => {
    const out = await run(scope(null, "any", true));
    const board = tile(out, "deals_on_the_board");
    expect(board.value).toBe(4);
    expect(board.details).toMatchObject({ dollars: 12_000_000 });
    const by = board.details!.by_deal_type as Record<string, { value: number; dollars: number }>;
    expect(Object.keys(by)).toEqual([...TYPES.map((t) => t.id), NO_DEAL_TYPE]);
    expect(Object.fromEntries(Object.entries(by).map(([k, v]) => [k, v.value]))).toEqual({
      "growth-capital": 1, "capex-financing": 0, abl: 1, "acquisition-financing": 0, refinancing: 1, "micro-debt": 0, [NO_DEAL_TYPE]: 2,
    });
    expect(by.abl.dollars).toBe(5_000_000);
    const avgBy = tile(out, "average_deal_on_the_board").details!.by_deal_type as Record<string, { value: number | null; no_data_reason?: string }>;
    expect(avgBy["micro-debt"]).toMatchObject({ value: null, no_data_reason: "no_deals_on_board_in_period" });
  });

  it('with "primary" the deal types add up exactly to the unfiltered tile', async () => {
    const out = await run(scope(null, "primary", true));
    const total = (key: string, field: string) => Object.values(tile(out, key).details!.by_deal_type as Record<string, Record<string, number>>).reduce((s, e) => s + e[field], 0);
    expect(total("deals_on_the_board", "value")).toBe(tile(out, "deals_on_the_board").value);
    expect(total("deals_on_the_board", "dollars")).toBe(12_000_000);
    expect(total("terms_conversion_rate", "cohort_deals")).toBe(5);
    expect(total("terms_conversion_rate", "total_in_scope_funding_sources")).toBe(4);
    // d1 is growth-capital first, so refinancing gets nothing from it on the board this month.
    expect((tile(out, "deals_on_the_board").details!.by_deal_type as Record<string, { value: number }>).refinancing.value).toBe(0);
  });

  it("combined with sourced_via a deal must satisfy both", async () => {
    const out = await run(scope([NO_DEAL_TYPE]), false, { values: ["Referral"], match: "exact" });
    expect(tile(out, "deals_on_the_board").value).toBe(0);
    const inbound = await run(scope(["growth-capital"]), false, { values: ["Inbound"], match: "exact" });
    expect(tile(inbound, "deals_on_the_board").value).toBe(1);
  });

  it("returns exactly the same tiles when no deal type option is used, and never writes", async () => {
    const { sb, writes } = fakeSb(tables);
    const plain = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], true, 0, 100, NOW);
    const unused = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], true, 0, 100, NOW, null, scope(null, "primary", false));
    expect(unused).toEqual(plain);
    expect(JSON.stringify(plain)).not.toContain("deal_type");
    await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], true, 0, 100, NOW, null, scope(["abl"], "any", true));
    expect(writes).toEqual([]);
  });
});

describe("Avg. New Deal on Board by Deal Type", () => {
  const tables = {
    deal_stage_history: [
      { deal_id: "a", changed_at: "2026-11-03T00:00:00Z", deals: { company: "Alpha Co", value: 2_000_000, manager: null } },
      { deal_id: "b", changed_at: "2026-11-04T00:00:00Z", deals: { company: "Beta Co", value: 6_000_000, manager: null } },
      { deal_id: "c", changed_at: "2026-11-05T00:00:00Z", deals: { company: "Gamma Co", value: 0, manager: null } },
    ],
    deals: [{ id: "a", deal_type: '["abl","refinancing"]' }, { id: "b", deal_type: '["refinancing"]' }, { id: "c", deal_type: null }],
  };
  const p = resolvePeriod("2026-11");

  it("is unchanged without a deal type option", async () => {
    const t = await avgNewDealOnBoard(fakeSb(tables).sb, p, true, 0, 100, null);
    expect(t.value).toBe(4_000_000);
    expect(t).not.toHaveProperty("details");
    expect(JSON.stringify(t)).not.toContain("deal_type");
  });

  it("averages only matching sized deals and breaks down every type", async () => {
    const t = await avgNewDealOnBoard(fakeSb(tables).sb, p, true, 0, 100, scope(["abl"], "any", true));
    expect(t.value).toBe(2_000_000);
    const by = t.details!.by_deal_type as Record<string, { value: number | null; denominator: number; no_data_reason?: string }>;
    expect(by.refinancing).toMatchObject({ value: 4_000_000, denominator: 2 });
    expect(by[NO_DEAL_TYPE]).toMatchObject({ value: null, no_data_reason: "no_sized_deals" });
    expect(Object.keys(by)).toHaveLength(TYPES.length + 1);
  });
});
