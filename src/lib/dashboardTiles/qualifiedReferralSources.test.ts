import { describe, it, expect } from "vitest";
import { computeQualifiedReferralSources, fetchQualifiedReferralInputs, type QualifiedReferralInputs } from "./qualifiedReferralSources";

const src = (id: string, name: string, created_at: string, contact_id: string | null = null) =>
  ({ id, name, contact_name: null, contact_id, company: null, channel: null, created_at });
const deal = (id: string, created_at: string, referred_by = "Dana Lee", referred_by_contact_id: string | null = null, company = `Co ${id}`) =>
  ({ id, company, referred_by, referred_by_contact_id, created_at });
/** By default every deal went on the board 10 days after it was sent over; pass offBoard to keep some off it. */
const input = (deals: QualifiedReferralInputs["deals"] = [], offBoard: string[] = []): QualifiedReferralInputs => ({
  sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")], deals,
  boardAt: new Map(deals.filter(d => !offBoard.includes(d.id) && Number.isFinite(Date.parse(d.created_at)))
    .map(d => [d.id, new Date(Date.parse(d.created_at) + 10 * 86_400_000).toISOString()])),
});
const jan = [new Date("2026-01-01T00:00:00Z"), new Date("2026-01-31T23:59:59.999Z")] as const;
const feb = [new Date("2026-02-01T00:00:00Z"), new Date("2026-02-28T23:59:59.999Z")] as const;
const now = new Date("2026-12-21T00:00:00Z");
const calc = (i: QualifiedReferralInputs) => computeQualifiedReferralSources(i, null, null, now);

describe("Qualified Referral Sources: deal on the board, sent within 90 days", () => {
  it("does not qualify on a deal that never reached the board", () => {
    expect(calc(input([deal("d1", "2026-02-09T12:00:00Z")], ["d1"])).qualified).toEqual([]);
  });
  it("skips an off-board deal and qualifies on the first deal that reached the board", () => {
    const i = input([deal("lead", "2026-01-20T12:00:00Z"), deal("d2", "2026-02-09T12:00:00Z")], ["lead"]);
    expect(calc(i).qualified[0]).toMatchObject({ deal_id: "d2", on_board_at: "2026-02-19T12:00:00.000Z" });
  });
  it("counts in the month the deal was sent over, even when it reached the board later", () => {
    const i = input([deal("d1", "2026-02-25T12:00:00Z")]);
    expect(computeQualifiedReferralSources(i, ...feb, now).qualified).toHaveLength(1);
    expect(computeQualifiedReferralSources(i, new Date("2026-03-01T00:00:00Z"), new Date("2026-03-31T23:59:59Z"), now).qualified).toEqual([]);
  });
  it("ignores a board entry that has not happened yet", () => {
    expect(computeQualifiedReferralSources(input([deal("d1", "2026-02-09T12:00:00Z")]), null, null, new Date("2026-02-12T00:00:00Z")).qualified).toEqual([]);
  });
  it("qualifies a deal sent 30 days after addition once it is on the board", () => {
    expect(calc(input([deal("d1", "2026-02-09T12:00:00Z")])).qualified[0]).toMatchObject({
      id: "s1", deal_id: "d1", first_referral_at: "2026-02-09T12:00:00Z", days_to_first_referral: 30,
    });
  });
  it("attributes a January source's February first referral to February only", () => {
    const i = input([deal("d1", "2026-02-09T12:00:00Z")]);
    expect(computeQualifiedReferralSources(i, ...jan, now).qualified).toEqual([]);
    expect(computeQualifiedReferralSources(i, ...feb, now).qualified).toHaveLength(1);
  });
  it("includes day 90 and excludes day 91", () => {
    expect(calc(input([deal("d1", "2026-04-10T12:00:00Z")])).qualified).toHaveLength(1);
    expect(calc(input([deal("d1", "2026-04-11T12:00:00Z")])).qualified).toEqual([]);
  });
  it("includes a same-time referral", () => {
    expect(calc(input([deal("d1", "2026-01-10T12:00:00Z")])).qualified[0].days_to_first_referral).toBe(0);
  });
  it("never substitutes a second deal when the first predates addition", () => {
    expect(calc(input([deal("d2", "2026-02-09T12:00:00Z"), deal("d1", "2026-01-09T12:00:00Z")])).qualified).toEqual([]);
  });
  it("uses the earliest deal, irrespective of input order and subsequent referrals", () => {
    const i = input([deal("d2", "2026-03-09T12:00:00Z"), deal("d1", "2026-02-09T12:00:00Z")]);
    expect(calc(i).qualified).toHaveLength(1);
    expect(calc(i).qualified[0].deal_id).toBe("d1");
    expect(computeQualifiedReferralSources(i, new Date("2026-03-01"), new Date("2026-03-31"), now).qualified).toEqual([]);
  });
  it("ignores test deals and invalid dates when finding the first real referral", () => {
    expect(calc(input([deal("test", "2026-01-11T12:00:00Z", "Dana Lee", null, "Example Deal"),
      deal("invalid", "invalid"), deal("d1", "2026-02-09T12:00:00Z")])).qualified[0].deal_id).toBe("d1");
  });
  it("matches the linked contact even without a referral display name", () => {
    const i = input([deal("d1", "2026-02-09T12:00:00Z", "", "c1")]);
    i.sources[0].contact_id = "c1";
    expect(calc(i).qualified).toHaveLength(1);
  });
  it("deduplicates sources using their earliest addition date", () => {
    const i = input([deal("d1", "2026-04-15T12:00:00Z")]);
    i.sources.push(src("s2", "dana  lee", "2026-03-01T12:00:00Z"));
    expect(calc(i).sourcesAdded).toBe(1);
    expect(calc(i).qualified).toEqual([]);
  });
  it("requires a source record and does not qualify unreferred names", () => {
    expect(calc({ ...input([deal("d1", "2026-02-09T12:00:00Z")]), sources: [] }).qualified).toEqual([]);
    expect(calc(input([deal("d1", "2026-02-09T12:00:00Z", "Other Person")])).qualified).toEqual([]);
  });
  it("reports pending sources inside the 90-day window and ignores future deals", () => {
    const i = input([deal("future", "2026-02-09T12:00:00Z")]);
    expect(computeQualifiedReferralSources(i, ...jan, new Date("2026-01-20"))).toMatchObject({ qualified: [], sourcesAdded: 1, stillInWindow: 1 });
    expect(computeQualifiedReferralSources(input(), ...jan, now).stillInWindow).toBe(0);
  });
  it("loads contact-only referrals tenant-scoped and reads board dates from the Active Pipeline stage history", async () => {
    const calls: Array<{ table: string; scope?: string; filter?: string; ids?: string[] }> = [];
    const data: Record<string, unknown[]> = {
      deals: [{ id: "d1", company: "Co", referred_by: "Dana Lee", referred_by_contact_id: null, created_at: "2026-02-09T12:00:00Z", pipeline_id: "active" },
        { id: "d2", company: "Other", referred_by: "Dana Lee", referred_by_contact_id: null, created_at: "2026-02-09T12:00:00Z", pipeline_id: "side" }],
      deal_pipelines: [{ id: "active", is_default: true }, { id: "side", is_default: false }],
      deal_stage_history: [
        { id: "h1", deal_id: "d1", changed_at: "2026-02-20T12:00:00Z", pipeline_id: "active", to_stage_id: "ndaneeds-list-sent" },
        { id: "h2", deal_id: "d2", changed_at: "2026-02-20T12:00:00Z", pipeline_id: "side", to_stage_id: "ndaneeds-list-sent" },
      ],
    };
    const sb = { from(table: string) {
      const c: (typeof calls)[number] = { table, scope: "", filter: "" }; calls.push(c);
      const result = () => Promise.resolve({ data: data[table] ?? [], error: null });
      const chain = { select: () => chain, eq: (col: string, id: string) => { if (col === "company_id") c.scope = id; return chain; },
        in: (_: string, ids: string[]) => { c.ids = ids; return chain; },
        or: (filter: string) => { c.filter = filter; return chain; }, order: () => chain, range: result,
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => result().then(ok, bad) };
      return chain;
    } };
    const out = await fetchQualifiedReferralInputs(sb as never, "workspace");
    expect(calls.map(c => c.table)).toEqual(["referral_sources", "deals", "deal_pipelines", "deal_stage_history"]);
    expect(calls.slice(0, 3).every(c => c.scope === "workspace")).toBe(true);
    expect(calls[1].filter).toBe("referred_by.not.is.null,referred_by_contact_id.not.is.null");
    expect(calls[3].ids).toEqual(["d1", "d2"]);
    expect([...out.boardAt]).toEqual([["d1", "2026-02-20T12:00:00Z"]]);
  });
});
