import { describe, it, expect } from "vitest";
import { computeQualifiedReferralSources, fetchQualifiedReferralInputs, type QualifiedReferralInputs } from "./qualifiedReferralSources";

const src = (id: string, name: string, created_at: string, contact_id: string | null = null) =>
  ({ id, name, contact_name: null, contact_id, company: null, channel: null, created_at });
const deal = (id: string, created_at: string, referred_by = "Dana Lee", referred_by_contact_id: string | null = null, company = `Co ${id}`) =>
  ({ id, company, referred_by, referred_by_contact_id, created_at });
const input = (deals: QualifiedReferralInputs["deals"] = []): QualifiedReferralInputs =>
  ({ sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")], deals });
const jan = [new Date("2026-01-01T00:00:00Z"), new Date("2026-01-31T23:59:59.999Z")] as const;
const feb = [new Date("2026-02-01T00:00:00Z"), new Date("2026-02-28T23:59:59.999Z")] as const;
const now = new Date("2026-12-21T00:00:00Z");
const calc = (i: QualifiedReferralInputs) => computeQualifiedReferralSources(i, null, null, now);

describe("Qualified Referral Sources: first deal within 90 days", () => {
  it("qualifies immediately on first deal creation without requiring board history", () => {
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
    expect(calc({ sources: [], deals: [deal("d1", "2026-02-09T12:00:00Z")] }).qualified).toEqual([]);
    expect(calc(input([deal("d1", "2026-02-09T12:00:00Z", "Other Person")])).qualified).toEqual([]);
  });
  it("reports pending sources inside the 90-day window and ignores future deals", () => {
    const i = input([deal("future", "2026-02-09T12:00:00Z")]);
    expect(computeQualifiedReferralSources(i, ...jan, new Date("2026-01-20"))).toMatchObject({ qualified: [], sourcesAdded: 1, stillInWindow: 1 });
    expect(computeQualifiedReferralSources(input(), ...jan, now).stillInWindow).toBe(0);
  });
  it("loads contact-only referrals tenant-scoped and does not read stage history", async () => {
    const calls: Array<{ table: string; scope?: string; filter?: string }> = [];
    const sb = { from(table: string) {
      const c = { table, scope: "", filter: "" }; calls.push(c);
      const chain = { select: () => chain, eq: (_: string, id: string) => { c.scope = id; return chain; },
        or: (filter: string) => { c.filter = filter; return chain; }, order: () => chain,
        range: () => Promise.resolve({ data: [], error: null }) };
      return chain;
    } };
    await fetchQualifiedReferralInputs(sb as never, "workspace");
    expect(calls.map(c => c.table)).toEqual(["referral_sources", "deals"]);
    expect(calls.every(c => c.scope === "workspace")).toBe(true);
    expect(calls[1].filter).toBe("referred_by.not.is.null,referred_by_contact_id.not.is.null");
  });
});
