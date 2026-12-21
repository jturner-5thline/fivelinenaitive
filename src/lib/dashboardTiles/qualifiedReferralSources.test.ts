import { describe, it, expect } from "vitest";
import { computeQualifiedReferralSources, type QualifiedReferralInputs } from "./qualifiedReferralSources";

const src = (id: string, name: string, created_at: string, contact_id: string | null = null) =>
  ({ id, name, contact_name: null, contact_id, company: null, channel: null, created_at });
const deal = (id: string, referred_by: string, referred_by_contact_id: string | null = null, company = `Co ${id}`) =>
  ({ id, company, referred_by, referred_by_contact_id, pipeline_id: "p" });
const inputs = (over: Partial<QualifiedReferralInputs>): QualifiedReferralInputs =>
  ({ sources: [], deals: [], boardAt: new Map(), ...over });
const Q1 = [new Date("2026-01-01T00:00:00Z"), new Date("2026-03-31T23:59:59Z")] as const;
const NOW = new Date("2026-12-01T00:00:00Z");
const names = (i: QualifiedReferralInputs, s = Q1[0], e = Q1[1], now = NOW) => computeQualifiedReferralSources(i, s, e, now).qualified.map((q) => q.name);

describe("Qualified Referral Sources", () => {
  it("counts a source added in the period whose referred deal went on the board within 60 days", () => {
    const r = computeQualifiedReferralSources(inputs({
      sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")],
      deals: [deal("d1", "dana lee")],
      boardAt: new Map([["d1", "2026-02-09T12:00:00Z"]]),
    }), Q1[0], Q1[1], NOW);
    expect(r.qualified).toHaveLength(1);
    expect(r.qualified[0]).toMatchObject({ id: "s1", deal_id: "d1", days_to_board: 30 });
    expect(r.sourcesAdded).toBe(1);
  });

  it("includes day 60 and excludes day 61", () => {
    const base = { sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")], deals: [deal("d1", "Dana Lee")] };
    expect(names(inputs({ ...base, boardAt: new Map([["d1", "2026-03-11T12:00:00Z"]]) }))).toEqual(["Dana Lee"]);
    expect(names(inputs({ ...base, boardAt: new Map([["d1", "2026-03-12T12:00:00Z"]]) }))).toEqual([]);
  });

  it("does not count a deal that went on the board before the source was added", () => {
    expect(names(inputs({
      sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")], deals: [deal("d1", "Dana Lee")],
      boardAt: new Map([["d1", "2026-01-09T12:00:00Z"]]),
    }))).toEqual([]);
  });

  it("does not count a referred deal that never went on the board, or a test deal", () => {
    expect(names(inputs({
      sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z")],
      deals: [deal("d1", "Dana Lee"), deal("d2", "Dana Lee", null, "Example Deal")],
      boardAt: new Map([["d2", "2026-01-20T12:00:00Z"]]),
    }))).toEqual([]);
  });

  it("only counts sources added in the selected period", () => {
    const i = inputs({
      sources: [src("s1", "Dana Lee", "2025-12-20T12:00:00Z")], deals: [deal("d1", "Dana Lee")],
      boardAt: new Map([["d1", "2026-01-15T12:00:00Z"]]),
    });
    expect(names(i)).toEqual([]);
    expect(names(i, new Date("2025-12-01T00:00:00Z"), new Date("2025-12-31T23:59:59Z"))).toEqual(["Dana Lee"]);
  });

  it("matches a deal by the linked contact when the names differ", () => {
    expect(names(inputs({
      sources: [src("s1", "Dana Lee", "2026-01-10T12:00:00Z", "c1")], deals: [deal("d1", "D. Lee at Acme", "c1")],
      boardAt: new Map([["d1", "2026-01-20T12:00:00Z"]]),
    }))).toEqual(["Dana Lee"]);
  });

  it("treats duplicate records of one source as one, dated from the earliest", () => {
    const r = computeQualifiedReferralSources(inputs({
      sources: [src("s2", "Dana Lee", "2026-03-01T12:00:00Z"), src("s1", "dana  lee", "2026-01-10T12:00:00Z")],
      deals: [deal("d1", "Dana Lee")], boardAt: new Map([["d1", "2026-04-15T12:00:00Z"]]),
    }), Q1[0], Q1[1], NOW);
    expect(r.sourcesAdded).toBe(1);
    expect(r.qualified).toEqual([]);
  });

  it("reports unqualified sources that still have time left", () => {
    const r = computeQualifiedReferralSources(inputs({ sources: [src("s1", "Dana Lee", "2026-03-20T12:00:00Z")] }),
      Q1[0], Q1[1], new Date("2026-04-01T00:00:00Z"));
    expect(r).toMatchObject({ sourcesAdded: 1, stillInWindow: 1 });
    expect(r.qualified).toEqual([]);
  });
});
