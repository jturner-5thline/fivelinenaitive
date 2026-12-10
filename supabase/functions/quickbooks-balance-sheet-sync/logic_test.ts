import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { localDate, planBalanceSheetDates, previousMonthEnd } from "./logic.ts";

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
