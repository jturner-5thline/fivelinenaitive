import { describe, it, expect } from "vitest";
import { createTitleMatcher, titleMatchesEntity, normalizeEntityName } from "../../entityTitleMatch";
import { loadReferralSourceMeetings } from "../../dashboardTiles/referralMeetings";
import { resolveSalesBdTiles, salesBdTiles, SALES_BD_TILE_KEYS } from "../salesBdTiles";
import { selectTiles } from "../tileSelection";
import { resolvePeriod, zonedTime } from "../dashboardPeriods";

type Body = { company_id: string; time_min: string; time_max: string };

/** Read-only fake client: tables return their registered rows; calendar invocations are scripted and recorded. */
function fakeSb(tables: Record<string, unknown[]>, calendar: (body: Body) => Promise<unknown[]>) {
  const reads: string[] = [];
  const writes: string[] = [];
  const invokes: Body[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const builder = (table: string) => {
    reads.push(table);
    let ranged: [number, number] | null = null;
    let single = false;
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "gte", "lte", "lt", "gt", "order", "limit", "ilike", "not", "is", "or", "neq", "filter"]) b[m] = () => b;
    for (const m of ["insert", "update", "upsert", "delete"]) b[m] = () => { writes.push(`${m}:${table}`); return b; };
    b.range = (a: number, z: number) => { ranged = [a, z]; return b; };
    b.maybeSingle = () => { single = true; return b; };
    b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const rows = tables[table] ?? [];
      const data = single ? rows[0] ?? null : ranged ? rows.slice(ranged[0], ranged[1] + 1) : rows;
      return Promise.resolve({ data, error: null }).then(resolve, reject);
    };
    return b;
  };
  const sb = {
    from: (t: string) => builder(t),
    rpc: () => Promise.resolve({ data: [], error: null }),
    functions: {
      invoke: async (name: string, opts: { body: Body }) => {
        expect(name).toBe("calendar-meetings-all");
        invokes.push(opts.body);
        inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
        try { return { data: { events: await calendar(opts.body) }, error: null }; }
        catch (error) { return { data: null, error }; }
        finally { inFlight -= 1; }
      },
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { sb: sb as any, reads, writes, invokes, maxInFlight: () => maxInFlight };
}

const months2026 = Array.from({ length: 12 }, (_, i) => resolvePeriod(`2026-${String(i + 1).padStart(2, "0")}`));
const meeting = (id: string, start: string, title = "Coffee with Armen") => ({
  id, title, start, attendees: [{ email: "armen@referrer.com" }, { email: "jt@5thline.co" }], attendee_domains: ["referrer.com", "5thline.co"],
});
/** One referral meeting per month on the 15th, plus one deal-name meeting and one manually removed meeting in March. */
const calendarFor = async (body: Body) => {
  const startMs = Date.parse(body.time_min); const endMs = Date.parse(body.time_max);
  const all = [
    ...months2026.map((p, i) => meeting(`m${i + 1}`, `${p.start.slice(0, 8)}15T16:00:00Z`)),
    meeting("deal-mtg", "2026-03-10T16:00:00Z", "Microvi diligence"),
    meeting("removed", "2026-03-11T16:00:00Z"),
  ];
  return all.filter((e) => { const t = Date.parse(e.start); return t >= startMs && t <= endMs; });
};
const baseTables = () => ({
  deals: [{ id: "d1", company: "Microvi", contact_email: null, company_url: null, crm_company_id: null }],
  referral_meeting_exclusions: [{ meeting_id: "removed" }],
  // 03:00 UTC on 1 Feb is still 31 Jan in Chicago, so it belongs to January.
  referral_sources: [
    { id: "s1", name: "Armen Krmzian", contact_name: null, company: "Bank of America", channel: "Banks", created_at: "2026-02-01T03:00:00Z" },
    { id: "s2", name: "Dana Lee", contact_name: null, company: "Acme", channel: "CPAs", created_at: "2026-05-20T15:00:00Z" },
  ],
});

describe("sales-bd-page: 12 monthly periods in one call", () => {
  it("returns all 12 periods, fetching each month's calendar with its exact Chicago bounds and the shared lookups once", async () => {
    const f = fakeSb(baseTables(), calendarFor);
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026, {
      tiles: ["meetings_with_referral_sources", "new_referral_sources_added"], includeRows: false, rowsOffset: 0, rowsLimit: 100,
    });
    expect(res.incomplete).toEqual([]);
    expect(res.periods.map((p) => p.period)).toEqual(months2026.map((p) => p.period));
    expect(f.invokes).toHaveLength(12);
    expect(f.invokes[0]).toMatchObject({
      time_min: zonedTime("2026-01-01", "00:00:00", "America/Chicago").toISOString(),
      time_max: zonedTime("2026-01-31", "23:59:59", "America/Chicago").toISOString(),
    });
    const meetings = res.periods.map((p) => p.tiles.find((t) => t.tile_key === "meetings_with_referral_sources")!.value);
    expect(meetings).toEqual(Array(12).fill(1)); // deal-name meeting and manual removal are excluded in March
    const sources = res.periods.map((p) => p.tiles.find((t) => t.tile_key === "new_referral_sources_added")!.value);
    expect(sources).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
    // Period-independent lookups are read once per request, not once per period.
    expect(f.reads.filter((t) => t === "referral_meeting_exclusions")).toHaveLength(1);
    expect(f.reads.filter((t) => t === "master_lenders")).toHaveLength(1);
    expect(f.reads.filter((t) => t === "sales_bd_rules")).toHaveLength(1);
    expect(f.writes).toEqual([]);
  });

  it("matches the page's own loader for each month", async () => {
    const f = fakeSb(baseTables(), calendarFor);
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026, {
      tiles: ["meetings_with_referral_sources"], includeRows: false, rowsOffset: 0, rowsLimit: 100,
    });
    for (const [i, p] of months2026.entries()) {
      const page = await loadReferralSourceMeetings(f.sb, "c1",
        zonedTime(p.start, "00:00:00", "America/Chicago").toISOString(), zonedTime(p.end, "23:59:59", "America/Chicago").toISOString());
      const visible = page.filter((m) => m.id !== "removed").length;
      expect(res.periods[i].tiles[0].value).toBe(visible);
    }
  });

  it("caps calendar reads in flight", async () => {
    const f = fakeSb(baseTables(), async (b) => { await new Promise((r) => setTimeout(r, 5)); return calendarFor(b); });
    await salesBdTiles(f.sb, "u1", "c1", months2026, { tiles: ["meetings_with_referral_sources"], includeRows: false, rowsOffset: 0, rowsLimit: 100 });
    expect(f.maxInFlight()).toBeLessThanOrEqual(3);
  });
});

describe("sales-bd-page: tiles filter", () => {
  it("skips the calendar and meeting lookups when only New Referral Sources Added is requested", async () => {
    const f = fakeSb(baseTables(), calendarFor);
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026.slice(0, 2), {
      tiles: ["new_referral_sources_added"], includeRows: false, rowsOffset: 0, rowsLimit: 100,
    });
    expect(f.invokes).toHaveLength(0);
    // Meeting-only lookups are not read.
    expect(f.reads).not.toContain("referral_meeting_exclusions");
    expect(f.reads).not.toContain("master_lenders");
    expect(res.periods[0].tiles.map((t) => t.tile_key)).toEqual(["new_referral_sources_added"]);
  });

  it("returns every tile in page order when no filter is given", async () => {
    const f = fakeSb(baseTables(), calendarFor);
    const res = await salesBdTiles(f.sb, "u1", "c1", [months2026[0]], { includeRows: false, rowsOffset: 0, rowsLimit: 100 });
    expect(res.periods[0].tiles.map((t) => t.tile_key)).toEqual([...SALES_BD_TILE_KEYS]);
  });

  it("rejects unknown tile keys", () => {
    expect(resolveSalesBdTiles(["meetings", "conversion_rate"])).toEqual({ error: expect.stringContaining("meetings") });
    expect(resolveSalesBdTiles(["conversion_rate"])).toEqual({ keys: ["conversion_rate"] });
    const periods = [{ period: "2026-01", tiles: [{ tile_key: "a" }, { tile_key: "b" }] }];
    expect(selectTiles(periods, ["b"], "x")).toEqual({ periods: [{ period: "2026-01", tiles: [{ tile_key: "b" }] }] });
    expect(selectTiles(periods, ["zzz"], "x")).toEqual({ error: expect.stringContaining("zzz") });
  });
});

describe("sales-bd-page: partial results instead of a failed call", () => {
  it("reports a period whose calendar read fails and still returns the others", async () => {
    const f = fakeSb(baseTables(), async (b) => {
      if (b.time_min.startsWith("2026-03")) throw new Error("upstream 502");
      return calendarFor(b);
    });
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026.slice(0, 4), {
      tiles: ["meetings_with_referral_sources", "new_referral_sources_added"], includeRows: false, rowsOffset: 0, rowsLimit: 100,
    });
    expect(res.incomplete).toEqual([{ period: "2026-03", tiles: ["meetings_with_referral_sources"], reason: "calendar-meetings-all failed: upstream 502" }]);
    const march = res.periods[2].tiles;
    expect(march[0]).toMatchObject({ value: null, no_data_reason: "not_computed: calendar-meetings-all failed: upstream 502" });
    expect(march[1].value).toBe(0);
    expect(res.periods[0].tiles[0].value).toBe(1);
  });

  it("stops waiting at the time budget and names the periods that did not finish", async () => {
    const f = fakeSb(baseTables(), (b) => (b.time_min.startsWith("2026-02") ? new Promise(() => {}) : calendarFor(b)));
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026.slice(0, 3), {
      tiles: ["meetings_with_referral_sources"], includeRows: false, rowsOffset: 0, rowsLimit: 100, budgetMs: 50,
    });
    expect(res.periods).toHaveLength(3);
    expect(res.incomplete.map((x) => x.period)).toEqual(["2026-02"]);
    expect(res.incomplete[0].reason).toMatch(/^timed_out/);
  });
});

describe("createTitleMatcher", () => {
  it("agrees with titleMatchesEntity", () => {
    const names = ["odk", "microvi", "back bar project", "hero fund", "great elm", "bank of america"].map(normalizeEntityName);
    const titles = ["ODK Media sync", "Brodkin intro", "Bar Back Project kickoff", "Hero Fund-5th Line Sync", "Great Elmm review",
      "Coffee with Armen", "", "Bank of America lunch", "America trip"].map(normalizeEntityName);
    const matcher = createTitleMatcher(names);
    for (const t of titles) expect(matcher(t)).toBe(names.some((n) => titleMatchesEntity(t, n)));
  });
});


describe("lender BD call count parity", () => {
  it("returns the combined total and reconciled categories, preserving manual removals", async () => {
    const tables = { ...baseTables(), master_lenders: [{ id: "l1", name: "LAGO", email: "person@lender.co" }] };
    const f = fakeSb(tables, async () => [
      meeting("bd", "2026-03-15T16:00:00Z"),
      { ...meeting("lender", "2026-03-15T16:00:00Z", "LAGO relationship introduction"), description: "Discuss partnership" },
      { ...meeting("deal", "2026-03-15T16:00:00Z", "LAGO catch up"), description: "Discuss deals" },
      meeting("removed", "2026-03-15T16:00:00Z", "LAGO relationship"),
    ]);
    const res = await salesBdTiles(f.sb, "u1", "c1", [resolvePeriod("2026-03")], {
      tiles: ["meetings_with_referral_sources"], includeRows: true, rowsOffset: 0, rowsLimit: 100,
    });
    const tile = res.periods[0].tiles[0];
    expect(tile.value).toBe(2);
    expect(tile.details).toMatchObject({ bd_calls_count: 1, lender_bd_calls_count: 1, removed_by_exclusion: 1 });
    expect(tile.rows).toEqual(expect.arrayContaining([expect.objectContaining({ id: "lender", call_type: "lender_bd" }), expect.objectContaining({ id: "bd", call_type: "bd" })]));
    expect(f.writes).toEqual([]);
  });
  it("identifies lenders beyond the first directory page", async () => {
    const f = fakeSb({ master_lenders: [
      ...Array.from({length: 1000}, (_, i) => ({ id: `l${i}`, name: `Source ${i}`, email: null, website: null })),
      { id: "last", name: "Last Lender", email: "person@last-lender.co", website: null },
    ] }, async () => [{ ...meeting("last", "2026-03-15T16:00:00Z"), attendee_domains: ["last-lender.co", "5thline.co"] }]);
    const result = await loadReferralSourceMeetings(f.sb, "c1", "2026-03-01T00:00:00Z", "2026-04-01T00:00:00Z");
    expect(result[0].call_type).toBe("lender_bd");
    expect(f.reads.filter((table) => table === "master_lenders")).toHaveLength(2);
  });
});

describe("qualified referral sources: qualification-month connector parity", () => {
  it("counts a January source in February when its February deal went on the board, and ignores a lead that never did", async () => {
    const f = fakeSb({
      referral_sources: [{ id: "s1", name: "Dana Lee", contact_name: null, contact_id: "c1", company: "Acme", channel: "CPAs", created_at: "2026-01-10T12:00:00Z" }],
      deals: [
        { id: "second", company: "Second Co", referred_by: "Dana Lee", referred_by_contact_id: "c1", created_at: "2026-03-10T12:00:00Z", pipeline_id: "active" },
        { id: "first", company: "First Co", referred_by: "Dana Lee", referred_by_contact_id: "c1", created_at: "2026-02-10T12:00:00Z", pipeline_id: "active" },
        { id: "lead", company: "Lead Co", referred_by: "Dana Lee", referred_by_contact_id: "c1", created_at: "2026-01-15T12:00:00Z", pipeline_id: "active" },
      ],
      deal_pipelines: [{ id: "active", is_default: true }],
      deal_stage_history: [
        { id: "h1", deal_id: "first", changed_at: "2026-03-05T12:00:00Z", pipeline_id: "active", to_stage_id: "ndaneeds-list-sent" },
        { id: "h2", deal_id: "second", changed_at: "2026-03-20T12:00:00Z", pipeline_id: "active", to_stage_id: "ndaneeds-list-sent" },
      ],
    }, async () => []);
    const res = await salesBdTiles(f.sb, "u1", "c1", months2026.slice(0, 3), {
      tiles: ["qualified_referral_sources"], includeRows: true, rowsOffset: 0, rowsLimit: 100,
      now: () => Date.parse("2026-12-21T00:00:00Z"),
    });
    expect(res.periods.map(p => p.tiles[0].value)).toEqual([0, 1, 0]);
    expect(res.periods[1].tiles[0].details).toMatchObject({ window_days: 90 });
    expect(res.periods[1].tiles[0].rows).toEqual([expect.objectContaining({ deal_id: "first", first_referral_at: "2026-02-10T12:00:00Z", days_to_first_referral: 31, on_board_at: "2026-03-05T12:00:00Z" })]);
    expect(f.reads).toContain("deal_stage_history");
    expect(f.invokes).toEqual([]);
    expect(f.writes).toEqual([]);
  });
});
