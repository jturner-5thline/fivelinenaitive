import { describe, expect, it } from "vitest";
import {
  CASH_ENTITIES,
  NO_BANK_TOTAL_NOTE,
  NO_MTD_SHEET_NOTE,
  NO_SHEET_NOTE,
  buildCashSeries,
  cashTotal,
  extractTotalBankAccounts,
  pickCashSources,
  type BalanceSheetMeta,
} from "./cashBalanceByEntity";

const [CAPITAL, ADVISORS, TECH, FINSERV] = CASH_ENTITIES.map((e) => e.realmId);
const NOW = new Date("2026-12-16T22:00:00Z");

const bankSection = (total: string) => ({
  type: "Section",
  group: "BankAccounts",
  Header: { ColData: [{ value: "Bank Accounts" }, { value: "" }] },
  Rows: { Row: [{ type: "Data", ColData: [{ value: "Chase Checking" }, { value: total }] }] },
  Summary: { ColData: [{ value: "Total Bank Accounts" }, { value: total }] },
});
const sheet = (bank: unknown, basis = "Accrual") => ({
  Header: { ReportBasis: basis },
  Rows: {
    Row: [
      {
        type: "Section",
        group: "TotalAssets",
        Header: { ColData: [{ value: "ASSETS" }] },
        Rows: {
          Row: [
            {
              type: "Section",
              group: "CurrentAssets",
              // Other sections come first: the bank section is not at a fixed position.
              Rows: { Row: [{ type: "Section", group: "AR", Summary: { ColData: [{ value: "Total Accounts Receivable" }, { value: "999.00" }] } }, ...(bank ? [bank] : [])] },
              Summary: { ColData: [{ value: "Total Current Assets" }, { value: "5000.00" }] },
            },
          ],
        },
        Summary: { ColData: [{ value: "TOTAL ASSETS" }, { value: "9000.00" }] },
      },
    ],
  },
});

describe("Total Bank Accounts from a stored balance sheet", () => {
  it("finds the section by its QBO group wherever it sits", () => {
    expect(extractTotalBankAccounts(sheet(bankSection("-1922.92")))).toBe(-1922.92);
  });
  it("falls back to the section labels when the group is absent", () => {
    const { group: _group, ...byLabel } = bankSection("520.53");
    expect(extractTotalBankAccounts(sheet(byLabel))).toBe(520.53);
  });
  it("returns no figure, not zero, when the section or its total is missing", () => {
    expect(extractTotalBankAccounts(sheet(null))).toBeNull();
    expect(extractTotalBankAccounts(sheet(bankSection("")))).toBeNull();
    expect(extractTotalBankAccounts(sheet(bankSection("n/a")))).toBeNull();
    expect(extractTotalBankAccounts(null)).toBeNull();
  });
});

const row = (id: string, realm: string, periodEnd: string, syncedAt: string): BalanceSheetMeta => ({ id, realm_id: realm, period_end: periodEnd, synced_at: syncedAt });

describe("which balance sheet a month reads", () => {
  it("uses a month-end sheet only when it was taken after the month closed", () => {
    const picked = pickCashSources([
      row("early", CAPITAL, "2026-04-30", "2026-04-01T11:46:00Z"), // stored a month ahead
      row("same-day", CAPITAL, "2026-08-31", "2026-09-01T01:08:00Z"), // still Aug 31 in Chicago
      row("closed", CAPITAL, "2026-11-30", "2026-12-10T18:52:00Z"),
      row("mid-month", CAPITAL, "2026-10-14", "2026-10-14T12:00:00Z"),
    ], NOW);
    expect([...picked.keys()]).toEqual([`${CAPITAL}:2026-11`]);
  });
  it("takes the newest closed copy when several exist", () => {
    const picked = pickCashSources([
      row("first", TECH, "2026-06-30", "2026-07-02T10:00:00Z"),
      row("second", TECH, "2026-06-30", "2026-12-16T22:40:00Z"),
    ], NOW);
    expect(picked.get(`${TECH}:2026-06`)?.id).toBe("second");
  });
  it("reads the open month from its most recent sheet", () => {
    const picked = pickCashSources([
      row("d10", FINSERV, "2026-12-10", "2026-12-10T18:00:00Z"),
      row("d16a", FINSERV, "2026-12-16", "2026-12-16T10:36:00Z"),
      row("d16b", FINSERV, "2026-12-16", "2026-12-16T11:36:00Z"),
      row("future", FINSERV, "2026-12-31", "2026-12-16T11:36:00Z"),
    ], NOW);
    expect(picked.get(`${FINSERV}:2026-12`)?.id).toBe("d16b");
  });
});

describe("the monthly series", () => {
  const sources = pickCashSources([
    row("c-oct", CAPITAL, "2026-10-31", "2026-11-02T10:00:00Z"),
    row("a-oct", ADVISORS, "2026-10-31", "2026-11-02T10:00:00Z"),
    row("t-oct", TECH, "2026-10-31", "2026-11-02T10:00:00Z"),
    row("f-oct", FINSERV, "2026-10-31", "2026-11-02T10:00:00Z"),
    row("c-dec", CAPITAL, "2026-12-16", "2026-12-16T11:36:00Z"),
  ], NOW);
  const reports = new Map<string, unknown>([
    ["c-oct", sheet(bankSection("-2000.50"), "Cash")],
    ["a-oct", sheet(bankSection("500.25"))],
    ["t-oct", sheet(null)],
    ["f-oct", sheet(bankSection("10000.00"))],
    ["c-dec", sheet(bankSection("42.00"))],
  ]);
  const series = buildCashSeries(sources, reports, NOW, { startMonth: "2026-09" });
  const [sep, oct, nov, dec] = series.months;

  it("covers every month through the open one", () => {
    expect(series.months.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(series.lastSyncedAt).toBe("2026-12-16T11:36:00Z");
  });
  it("leaves a missing month empty and flags it, never carrying a value forward", () => {
    for (const month of [sep, nov]) {
      expect(month.points.every((p) => p.cash === null && p.note === NO_SHEET_NOTE)).toBe(true);
      expect(cashTotal(month).total).toBeNull();
    }
  });
  it("reports each entity's figure with its source and flags an unparseable sheet", () => {
    expect(oct.label).toBe("Oct 2026");
    expect(oct.points.map((p) => p.cash)).toEqual([-2000.5, 500.25, null, 10000]);
    expect(oct.points[0]).toMatchObject({ sourcePeriodEnd: "2026-10-31", reportBasis: "Cash", note: null });
    expect(oct.points[2].note).toBe(NO_BANK_TOTAL_NOTE);
  });
  it("totals only the visible entities that have a figure, negatives included", () => {
    expect(cashTotal(oct)).toEqual({ total: 8499.75, missing: ["5th Line Technologies"], shown: 4 });
    expect(cashTotal(oct, [CAPITAL, ADVISORS])).toEqual({ total: -1500.25, missing: [], shown: 2 });
    expect(cashTotal(oct, [])).toEqual({ total: null, missing: [], shown: 0 });
  });
  it("labels the open month as month-to-date with its as-of date", () => {
    expect(dec.isMonthToDate).toBe(true);
    expect(dec.label).toBe("Dec 2026 (as of Dec 16)");
    expect(dec.points[0].cash).toBe(42);
    expect(dec.points[1].note).toBe(NO_MTD_SHEET_NOTE);
  });
});
