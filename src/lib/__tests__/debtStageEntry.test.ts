import { describe, it, expect } from "vitest";
import { computeStageEntryMetric, fetchStageEntryRows, firstClosedEntryRows, rollingAnchor, rollingMonthsWindow } from "../dashboardTiles/debtStageEntry";

const ACTIVE = "b78ad452-b489-4c89-8a91-789347c05f79";
const INDEV = "40b17dfb-9122-49e0-bf7c-5aa993d5d615";
const SIGNED = ["final-credit-items", "terms-issued", "in-due-diligence", "funded-invoiced"];
const OPTS = { firstEverInWindow: true, historyPipelineIds: [ACTIVE] };
const row = (deal_id: string, changed_at: string, to_stage: string, company: string, value = 1_000_000, pipeline_id = ACTIVE) => ({
  deal_id, changed_at, to_stage, pipeline_id, deals: { company, value, pipeline_id, stage: to_stage },
});

describe("Deals Closed lifetime entry (tiles, dollars and averages)", () => {
  const stages = ["funded-invoiced", "closed-won"];
  const jan = { startDate: "2025-01-01", endDate: "2025-01-31" };
  const feb = { startDate: "2026-02-01", endDate: "2026-02-28" };
  const entries = [
    row("a", "2026-02-10T10:00:00Z", "Closed Won", "Alpha", 9_000_000),
    row("a", "2025-01-10T10:00:00Z", "Funded / Invoiced", "Alpha", 2_000_000),
    row("b", "2026-02-11T10:00:00Z", "Closed Won", "Bravo", 4_000_000),
  ];

  it("counts the first closing across all history, even when input is unsorted", () => {
    const r = computeStageEntryMetric(entries, stages, jan, [ACTIVE]);
    expect(r.deals.map((d) => [d.deal_id, d.entered_at])).toEqual([["a", "2025-01-10T10:00:00Z"]]);
    expect(r.count).toBe(1);
    expect(r.dollarVolume).toBe(2_000_000);
    expect(r.dollarVolume / r.count).toBe(2_000_000);
  });

  it("does not recount Funded → Closed Won in another month or year", () => {
    const r = computeStageEntryMetric(entries, ["funded-invoiced"], feb, [ACTIVE]);
    expect(r.deals.map((d) => d.deal_id)).toEqual(["b"]);
    expect(r.dollarVolume).toBe(4_000_000);
    expect(r.deals[0].entered_at).toBe("2026-02-11T10:00:00Z");
  });

  it("does not recount repeated Funded entries or an entry before 2025", () => {
    const history = [row("a", "2024-12-01T00:00:00Z", "funded-invoiced", "Alpha"), ...entries];
    expect(computeStageEntryMetric(history, stages, jan, [ACTIVE]).count).toBe(0);
    expect(firstClosedEntryRows(history).filter((r) => r.deal_id === "a")).toHaveLength(1);
  });

  it("reads every history page without a period lower bound and suppresses later synthetic closings", async () => {
    const pages = [Array.from({ length: 1000 }, (_, i) => row(`old-${i}`, "2024-01-01T00:00:00Z", "funded-invoiced", `Old ${i}`)), [row("a", "2025-01-10T10:00:00Z", "Funded / Invoiced", "Alpha")]];
    const calls: Array<[string, string, unknown]> = [];
    let page = 0;
    const sb = { from(table: string) {
      const q: Record<string, unknown> = {};
      for (const method of ["select", "eq", "in", "gte", "lte", "order"]) q[method] = (...args: unknown[]) => { calls.push([table, method, args[0]]); return q; };
      q.range = () => Promise.resolve({ data: pages[page++] ?? [], error: null });
      q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === "deals" ? [{ id: "a", company: "Alpha", value: 1_000_000, stage: "funded-invoiced", pipeline_id: ACTIVE, closing_date: "2026-02-10" }] : [], error: null }).then(resolve);
      return q;
    } };
    const fetched = await fetchStageEntryRows(sb as never, stages, { start: feb.startDate, end: feb.endDate }, [ACTIVE]);
    expect(page).toBe(2);
    expect(calls.some(([table, method]) => table === "deal_stage_history" && (method === "gte" || method === "lte"))).toBe(false);
    expect(fetched.find((r) => r.deal_id === "a")?.changed_at).toBe("2025-01-10T10:00:00Z");
    expect(computeStageEntryMetric(fetched, stages, feb, [ACTIVE]).count).toBe(0);
  });

  it("keeps non-closing stage metrics period-based", () => {
    const history = [row("a", "2025-01-10T00:00:00Z", "terms-issued", "Alpha"), row("a", "2026-02-10T00:00:00Z", "terms-issued", "Alpha")];
    expect(computeStageEntryMetric(history, ["terms-issued"], feb, [ACTIVE], {}, { start: feb.startDate, end: feb.endDate }).count).toBe(1);
  });
});

describe("Debt Deals Signed (shared dashboard + connector calculation)", () => {
  const rows = [
    row("a", "2026-03-10T10:00:00Z", "final-credit-items", "Alpha"),
    row("a", "2026-05-02T10:00:00Z", "Terms Issued", "Alpha"),
    row("b", "2026-05-06T10:00:00Z", "TERMS ISSUED", "Bravo", 2_000_000),
    row("c", "2026-05-20T10:00:00Z", "Final Credit Items", "Test deal"),
    row("d", "2026-05-21T10:00:00Z", "final-credit-items", "Delta", 3_000_000, INDEV),
  ];
  const may = { startDate: "2026-05-01", endDate: "2026-05-31" };

  it("counts only deals whose first-ever signed entry is in the period", () => {
    const r = computeStageEntryMetric(rows, SIGNED, may, [ACTIVE, INDEV], OPTS);
    expect(r.deals.map((d) => d.deal_id)).toEqual(["b"]);
    expect(r.count).toBe(1);
    expect(r.dollarVolume).toBe(2_000_000);
  });

  it("collapses deals sharing a company name, keeping the earliest entry", () => {
    const dup = [...rows, row("e", "2026-05-25T10:00:00Z", "final-credit-items", "bravo ", 9)];
    expect(computeStageEntryMetric(dup, SIGNED, may, [ACTIVE, INDEV], OPTS).count).toBe(1);
  });

  it("gives the same result from a wider fetch window as from the period's own window", () => {
    const opts = { calendarYearDedupe: true, exactStageLabels: ["proposal-issued"] };
    const prop = [row("p", "2026-04-01T00:00:00Z", "proposal-issued", "P"), row("q", "2026-06-01T00:00:00Z", "proposal-issued", "Q")];
    const narrow = computeStageEntryMetric(prop.slice(0, 1), ["proposal-issued"], { startDate: "2026-04-01", endDate: "2026-04-30" }, [ACTIVE], opts);
    const wide = computeStageEntryMetric(prop, ["proposal-issued"], { startDate: "2026-04-01", endDate: "2026-04-30" }, [ACTIVE], opts, { start: "2026-01-01", end: "2026-04-30" });
    expect(wide.count).toBe(narrow.count);
  });

  it("anchors rolling windows at period end capped at the current month", () => {
    expect(rollingAnchor("2026-06-30", new Date("2026-11-17T00:00:00Z"))).toBe("2026-06-30");
    expect(rollingAnchor("2026-12-31", new Date("2026-11-17T00:00:00Z"))).toBe("2026-11-30");
    expect(rollingMonthsWindow("2026-10-31", 6)).toEqual({ startDate: "2026-05-01", endDate: "2026-10-31" });
  });
});
