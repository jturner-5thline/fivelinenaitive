import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  isClosedMonthEnd,
  localDate,
  missingPnlPeriods,
  monthEndsBetween,
  pendingPnlBatches,
  pnlBatches,
  pnlHistoryRange,
  planMonthEndBackfill,
  monthEndOf,
  needsAgingReport,
  planBalanceSheetDates,
  planCashFlowPeriods,
  planPnlPeriods,
  pnlPeriodsBetween,
  previousMonthEnd,
} from "./logic.ts";

Deno.test("local date follows the business time zone, not UTC", () => {
  // 04:36 UTC on Jan 1 is still Dec 31 in Chicago.
  assertEquals(localDate(new Date("2027-01-01T04:36:00Z")), "2026-12-31");
  assertEquals(localDate(new Date("2026-12-10T18:48:00Z")), "2026-12-10");
});

Deno.test("previous month-end handles year start and leap years", () => {
  assertEquals(previousMonthEnd("2026-12-10"), "2026-11-30");
  assertEquals(previousMonthEnd("2027-01-01"), "2026-12-31");
  assertEquals(previousMonthEnd("2028-03-15"), "2028-02-29");
});

Deno.test("nothing stored since mid-November: fetch the missed month-end and today", () => {
  const plan = planBalanceSheetDates(new Date("2026-12-10T18:48:00Z"), [
    { period_end: "2026-11-14", synced_at: "2026-11-14T16:02:16Z" },
  ]);
  assertEquals(plan, ["2026-11-30", "2026-12-10"]);
});

Deno.test("a month-end snapshot taken before the month closed does not count as final", () => {
  const plan = planBalanceSheetDates(new Date("2026-12-01T11:36:00Z"), [
    { period_end: "2026-11-30", synced_at: "2026-12-01T04:36:00Z" }, // 22:36 on Nov 30 locally
  ]);
  assertEquals(plan, ["2026-11-30", "2026-12-01"]);
});

Deno.test("a closed month-end and a fresh snapshot for today mean no fetch", () => {
  const plan = planBalanceSheetDates(new Date("2026-12-10T19:00:00Z"), [
    { period_end: "2026-11-30", synced_at: "2026-12-10T18:50:00Z" },
    { period_end: "2026-12-10", synced_at: "2026-12-10T18:50:05Z" },
  ]);
  assertEquals(plan, []);
});

Deno.test("an older snapshot for today is refreshed with a new row", () => {
  const plan = planBalanceSheetDates(new Date("2026-12-11T04:36:00Z"), [
    { period_end: "2026-11-30", synced_at: "2026-12-10T18:50:00Z" },
    { period_end: "2026-12-10", synced_at: "2026-12-10T11:36:00Z" },
  ]);
  assertEquals(plan, ["2026-12-10"]);
});

Deno.test("on the last day of a month, today's snapshot is the month-end snapshot", () => {
  const plan = planBalanceSheetDates(new Date("2027-01-01T04:36:00Z"), [
    { period_end: "2026-11-30", synced_at: "2026-12-01T11:36:00Z" },
  ]);
  assertEquals(plan, ["2026-12-31"]);
});

Deno.test("rows with missing or unreadable dates are ignored", () => {
  const plan = planBalanceSheetDates(new Date("2026-12-10T18:48:00Z"), [
    { period_end: null, synced_at: "2026-12-10T18:00:00Z" },
    { period_end: "2026-12-10", synced_at: "not a date" },
  ]);
  assertEquals(plan, ["2026-11-30", "2026-12-10"]);
});

Deno.test("aging report is fetched unless one was stored in the last few hours", () => {
  const now = new Date("2026-12-10T18:48:00Z");
  assertEquals(needsAgingReport(now, []), true);
  assertEquals(needsAgingReport(now, [{ synced_at: "2026-11-14T16:02:17Z" }]), true);
  assertEquals(needsAgingReport(now, [{ synced_at: "2026-12-10T11:36:00Z" }]), true); // 7h old
  assertEquals(needsAgingReport(now, [{ synced_at: "2026-12-10T15:00:00Z" }]), false);
  assertEquals(needsAgingReport(now, [{ synced_at: null }, { synced_at: "not a date" }]), true);
});

Deno.test("month end of a date handles leap years and December", () => {
  assertEquals(monthEndOf("2028-02-10"), "2028-02-29");
  assertEquals(monthEndOf("2026-12-31"), "2026-12-31");
});

Deno.test("cash flow: fetch the closed month and today, both year-to-date", () => {
  assertEquals(planCashFlowPeriods(new Date("2026-12-10T18:48:00Z"), []), [
    { start_date: "2026-01-01", end_date: "2026-11-30" },
    { start_date: "2026-01-01", end_date: "2026-12-10" },
  ]);
});

Deno.test("cash flow: a period that is already stored is never fetched again", () => {
  const plan = planCashFlowPeriods(new Date("2026-12-10T18:48:00Z"), [
    { period_start: "2026-01-01", period_end: "2026-11-30" },
    { period_start: "2026-01-01", period_end: "2026-12-10" },
    { period_start: "2026-12-01", period_end: "2026-12-10" }, // different period, irrelevant
  ]);
  assertEquals(plan, []);
});

Deno.test("cash flow: the last day of a month waits for the next day's closed-month fetch", () => {
  // 22:36 on Dec 31 locally: no fetch through today, November already stored.
  const stored = [{ period_start: "2026-01-01", period_end: "2026-11-30" }];
  assertEquals(planCashFlowPeriods(new Date("2027-01-01T04:36:00Z"), stored), []);
  // 05:36 on Jan 1 locally: the full prior year, then the new year to date.
  assertEquals(planCashFlowPeriods(new Date("2027-01-01T11:36:00Z"), stored), [
    { start_date: "2026-01-01", end_date: "2026-12-31" },
    { start_date: "2027-01-01", end_date: "2027-01-01" },
  ]);
});


Deno.test("month-ends run oldest first and respect leap years", () => {
  assertEquals(monthEndsBetween("2025-01-31", "2025-04-30"), ["2025-01-31", "2025-02-28", "2025-03-31", "2025-04-30"]);
  assertEquals(monthEndsBetween("2027-12-31", "2028-02-29"), ["2027-12-31", "2028-01-31", "2028-02-29"]);
  assertEquals(monthEndsBetween("2026-12-31", "2026-11-30"), []);
});

Deno.test("a month-end sheet counts only when taken after the month closed", () => {
  // Stored on April 1 for April 30: a future-dated sheet, not the closed month.
  assertEquals(isClosedMonthEnd({ period_end: "2026-04-30", synced_at: "2026-04-01T11:46:00Z" }, "2026-04-30"), false);
  // 01:08 UTC on Sep 1 is still Aug 31 in Chicago.
  assertEquals(isClosedMonthEnd({ period_end: "2026-08-31", synced_at: "2026-09-01T01:08:26Z" }, "2026-08-31"), false);
  assertEquals(isClosedMonthEnd({ period_end: "2026-11-30", synced_at: "2026-12-10T18:52:31Z" }, "2026-11-30"), true);
  assertEquals(isClosedMonthEnd({ period_end: "2026-11-14", synced_at: "2026-12-10T18:52:31Z" }, "2026-11-30"), false);
});

Deno.test("backfill skips stored closed month-ends, stops at the last closed month and batches", () => {
  const now = new Date("2026-12-16T22:00:00Z");
  const stored = [
    { period_end: "2026-11-30", synced_at: "2026-12-10T18:52:31Z" },
    { period_end: "2026-10-31", synced_at: "2026-10-20T10:00:00Z" },
  ];
  assertEquals(planMonthEndBackfill(now, stored, "2026-09-30"), { dates: ["2026-09-30", "2026-10-31"], remaining: 0 });
  assertEquals(planMonthEndBackfill(now, stored, "2026-09-30", 1), { dates: ["2026-09-30"], remaining: 1 });
  const all = planMonthEndBackfill(now, stored);
  assertEquals(all.dates.length, 22);
  assertEquals(all.dates[0], "2025-01-31");
  assertEquals(all.dates.includes("2026-12-31"), false);
});

const span = (p: { start_date: string; end_date: string }) => `${p.start_date}..${p.end_date}`;

Deno.test("daily P&L refresh covers the current month, three prior months and their quarters", () => {
  // Jan 1 2027 in Chicago.
  assertEquals(planPnlPeriods(new Date("2027-01-01T22:00:00Z")).map(span), [
    "2026-10-01..2026-10-31",
    "2026-11-01..2026-11-30",
    "2026-12-01..2026-12-31",
    "2027-01-01..2027-01-31",
    "2026-10-01..2026-12-31",
    "2027-01-01..2027-03-31",
  ]);
});

Deno.test("P&L months follow the business time zone, not UTC", () => {
  // 04:36 UTC on Jan 1 is still Dec 31 in Chicago.
  assertEquals(planPnlPeriods(new Date("2027-01-01T04:36:00Z")).map(span), [
    "2026-09-01..2026-09-30",
    "2026-10-01..2026-10-31",
    "2026-11-01..2026-11-30",
    "2026-12-01..2026-12-31",
    "2026-07-01..2026-09-30",
    "2026-10-01..2026-12-31",
  ]);
});

Deno.test("an explicit P&L range returns those months and quarters only", () => {
  assertEquals(pnlPeriodsBetween("2026-10", "2026-12").map(span), [
    "2026-10-01..2026-10-31",
    "2026-11-01..2026-11-30",
    "2026-12-01..2026-12-31",
    "2026-10-01..2026-12-31",
  ]);
});

Deno.test("a period that was not refreshed is reported", () => {
  const wanted = pnlPeriodsBetween("2026-10", "2026-11");
  const missing = missingPnlPeriods(wanted, [
    { period_start: "2026-10-01", period_end: "2026-10-31" },
    { period_start: "2026-11-01", period_end: "2026-11-30" },
  ]);
  assertEquals(missing.map(span), ["2026-10-01..2026-12-31"]);
});

Deno.test("weekly history covers January of the prior year through the current month, a quarter at a time", () => {
  assertEquals(pnlHistoryRange(new Date("2027-01-02T07:21:00Z")), { from: "2026-01", through: "2027-01" });
  assertEquals(pnlHistoryRange(new Date("2027-12-31T20:00:00Z")), { from: "2026-01", through: "2027-12" });
  const batches = pnlBatches({ from: "2026-01", through: "2027-01" });
  assertEquals(batches.map((b) => `${b.from}..${b.through}`), [
    "2026-01..2026-03", "2026-04..2026-06", "2026-07..2026-09", "2026-10..2026-12", "2027-01..2027-01",
  ]);
  // Every month and quarter of the range, each once.
  const covered = batches.flatMap((b) => pnlPeriodsBetween(b.from, b.through).map(span));
  assertEquals(new Set(covered).size, 13 + 5);
  assertEquals(covered.length, 13 + 5);
});

Deno.test("a repeat history run does only the quarters left over, newest last", () => {
  const batches = pnlBatches({ from: "2026-01", through: "2026-09" });
  const all = batches.flatMap((b) => pnlPeriodsBetween(b.from, b.through))
    .map((p) => ({ period_start: p.start_date, period_end: p.end_date }));
  assertEquals(pendingPnlBatches(batches, all), []);
  const oneMissing = all.filter((p) => p.period_start !== "2026-02-01");
  assertEquals(pendingPnlBatches(batches, oneMissing).map((b) => b.from), ["2026-01", "2026-07"]);
});
