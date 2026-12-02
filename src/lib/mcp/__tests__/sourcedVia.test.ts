import { describe, it, expect } from "vitest";
import { matchesSourcedVia, parseSourcedVia, sourcedViaOrExpression, type SourcedViaFilter } from "../sourcedVia";
import { debtAdvisoryTiles, SOURCED_VIA_DEBT_TILES } from "../debtAdvisoryTiles";
import { DEBT_ACTIVE_PIPELINE_ID } from "../../dashboardTiles/debtStageEntry";
import { resolvePeriod } from "../dashboardPeriods";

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

const inbound: SourcedViaFilter = { values: ["Inbound"], match: "exact" };

describe("Sourced Via matching", () => {
  it("matches the Inbound tag case-insensitively and ignores other sources", () => {
    expect(matchesSourcedVia("Inbound", inbound)).toBe(true);
    expect(matchesSourcedVia(" inbound ", inbound)).toBe(true);
    expect(matchesSourcedVia("Referral", inbound)).toBe(false);
    expect(matchesSourcedVia(null, inbound)).toBe(false);
  });

  it("starts_with also matches Referral variants; exact does not", () => {
    expect(matchesSourcedVia("Referral - Service Provider", { values: ["Referral"], match: "starts_with" })).toBe(true);
    expect(matchesSourcedVia("Referral - Service Provider", { values: ["Referral"], match: "exact" })).toBe(false);
  });

  it('"(none)" matches deals with no tag', () => {
    const none: SourcedViaFilter = { values: ["(none)"], match: "exact" };
    expect(matchesSourcedVia(null, none)).toBe(true);
    expect(matchesSourcedVia("  ", none)).toBe(true);
    expect(matchesSourcedVia("Inbound", none)).toBe(false);
  });

  it("rejects values that could break the database filter", () => {
    expect(parseSourcedVia("Inbound,stage.eq.x").error).toContain("unsupported");
    expect(parseSourcedVia("100%").error).toContain("unsupported");
    expect(parseSourcedVia(undefined)).toEqual({ filter: null });
    expect(parseSourcedVia(["Inbound", "Referral"], "starts_with")).toEqual({ filter: { values: ["Inbound", "Referral"], match: "starts_with" } });
  });

  it("builds a case-insensitive database filter", () => {
    expect(sourcedViaOrExpression(inbound)).toBe('sourced_via.ilike."Inbound"');
    expect(sourcedViaOrExpression({ values: ["Referral", "(none)"], match: "starts_with" }))
      .toBe('sourced_via.ilike."Referral*",sourced_via.is.null,sourced_via.eq.');
  });
});

describe("Debt Advisory Deals & Dollars on the Board by Sourced Via", () => {
  const entry = (deal_id: string, company: string, value: number, changed_at: string) => ({
    deal_id, changed_at, to_stage: "NDA/Needs List Sent", to_stage_id: null, from_stage_id: null, changed_by: null,
    pipeline_id: DEBT_ACTIVE_PIPELINE_ID,
    deals: { company, value, manager: null, stage: "ndaneeds-list-sent", pipeline_id: DEBT_ACTIVE_PIPELINE_ID, status: "active", mrr: 0, deal_owner: "James Turner" },
  });
  const tables = {
    deal_stage_history: [
      entry("d1", "Alpha Co", 2_000_000, "2026-11-03T15:00:00Z"),
      entry("d2", "Beta Co", 5_000_000, "2026-11-10T15:00:00Z"),
      entry("d3", "Gamma Co", 1_000_000, "2026-11-20T15:00:00Z"),
      entry("d4", "Delta Co", 9_000_000, "2026-10-20T15:00:00Z"),
    ],
    deals: [
      { id: "d1", sourced_via: "Inbound" },
      { id: "d2", sourced_via: "Referral" },
      { id: "d3", sourced_via: " inbound" },
      { id: "d4", sourced_via: "Inbound" },
    ],
  };

  it("counts only Inbound deals that came on the board in the period, with their dollars", async () => {
    const { sb, writes } = fakeSb(tables);
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], true, 0, 100, new Date("2026-12-02T00:00:00Z"), inbound);
    const board = out.tiles.find((t) => t.tile_key === "deals_on_the_board")!;
    expect(board.value).toBe(2);
    expect(board.details).toMatchObject({ dollars: 3_000_000 });
    expect((board.rows as Array<{ deal_id: string }>).map((r) => r.deal_id).sort()).toEqual(["d1", "d3"]);
    expect(out.tiles.find((t) => t.tile_key === "average_deal_on_the_board")!.value).toBe(1_500_000);
    expect(writes).toEqual([]);
  });

  it("returns only tiles that can be split by lead source", async () => {
    const { sb } = fakeSb(tables);
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], false, 0, 100, new Date("2026-12-02T00:00:00Z"), inbound);
    expect(out.tiles.map((t) => t.tile_key)).toEqual([...SOURCED_VIA_DEBT_TILES]);
  });

  it("without a filter still counts every deal on the board", async () => {
    const { sb } = fakeSb(tables);
    const [out] = await debtAdvisoryTiles(sb, [resolvePeriod("2026-11")], false, 0, 100, new Date("2026-12-02T00:00:00Z"));
    const board = out.tiles.find((t) => t.tile_key === "deals_on_the_board")!;
    expect(board.value).toBe(3);
    expect(board.details).toMatchObject({ dollars: 8_000_000 });
  });
});
