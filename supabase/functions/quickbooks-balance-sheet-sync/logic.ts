// Decides which balance-sheet dates still need a stored snapshot.
// Pure and insert-only by design: it never selects an existing row for change.

export const BUSINESS_TIME_ZONE = "America/Chicago";
/** A snapshot for today newer than this is reused instead of fetched again. */
export const MIN_REFRESH_HOURS = 5;

export interface StoredBalanceSheet {
  period_end: string | null;
  synced_at: string | null;
}

/** Calendar date (YYYY-MM-DD) of `at` in the business time zone. */
export function localDate(at: Date, timeZone: string = BUSINESS_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** Last day of the month before the month `today` (YYYY-MM-DD) falls in. */
export function previousMonthEnd(today: string): string {
  const [year, month] = today.split("-").map(Number);
  // Day 0 of the current month is the last day of the previous month.
  return new Date(Date.UTC(year, month - 1, 0)).toISOString().slice(0, 10);
}

/**
 * Dates to fetch now, oldest first:
 * - the previous month-end, until a snapshot taken after that month closed exists;
 * - today, unless a snapshot for today was stored in the last few hours.
 * When today is itself a month-end, today's snapshot is the month-end one.
 */
export function planBalanceSheetDates(
  now: Date,
  stored: StoredBalanceSheet[],
  timeZone: string = BUSINESS_TIME_ZONE,
): string[] {
  const today = localDate(now, timeZone);
  const monthEnd = previousMonthEnd(today);
  const freshAfter = now.getTime() - MIN_REFRESH_HOURS * 3_600_000;

  let hasClosedMonthEnd = false;
  let hasFreshToday = false;
  for (const row of stored) {
    if (!row.period_end || !row.synced_at) continue;
    const syncedAt = new Date(row.synced_at);
    if (Number.isNaN(syncedAt.getTime())) continue;
    if (row.period_end === monthEnd && localDate(syncedAt, timeZone) > monthEnd) hasClosedMonthEnd = true;
    if (row.period_end === today && syncedAt.getTime() >= freshAfter) hasFreshToday = true;
  }

  const dates: string[] = [];
  if (!hasClosedMonthEnd) dates.push(monthEnd);
  if (!hasFreshToday) dates.push(today);
  return dates;
}

export interface StoredReportTime {
  synced_at: string | null;
}

/**
 * Aging reports are always "as of now" and carry no period, so one is fetched
 * unless a copy was already stored in the last few hours.
 */
export function needsAgingReport(now: Date, stored: StoredReportTime[]): boolean {
  const freshAfter = now.getTime() - MIN_REFRESH_HOURS * 3_600_000;
  return !stored.some((row) => {
    if (!row.synced_at) return false;
    const syncedAt = new Date(row.synced_at).getTime();
    return !Number.isNaN(syncedAt) && syncedAt >= freshAfter;
  });
}

export interface CashFlowPeriod {
  start_date: string;
  end_date: string;
}

export interface StoredCashFlowPeriod {
  period_start: string | null;
  period_end: string | null;
}

/** Last day of the month `date` (YYYY-MM-DD) falls in. */
export function monthEndOf(date: string): string {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

/**
 * Year-to-date cash-flow periods to fetch now, oldest first. A period is
 * fetched only when nothing is stored under it yet, because quickbooks-sync
 * overwrites cash-flow buckets saved under the same period:
 * - January 1 of the previous month-end's year through that month-end;
 * - January 1 through today, except on the last day of a month, which is left
 *   for the next day's month-end fetch so it holds the closed month.
 */
export function planCashFlowPeriods(
  now: Date,
  stored: StoredCashFlowPeriod[],
  timeZone: string = BUSINESS_TIME_ZONE,
): CashFlowPeriod[] {
  const today = localDate(now, timeZone);
  const monthEnd = previousMonthEnd(today);
  const has = (p: CashFlowPeriod) =>
    stored.some((row) => row.period_start === p.start_date && row.period_end === p.end_date);

  const candidates: CashFlowPeriod[] = [
    { start_date: `${monthEnd.slice(0, 4)}-01-01`, end_date: monthEnd },
  ];
  if (today !== monthEndOf(today)) {
    candidates.push({ start_date: `${today.slice(0, 4)}-01-01`, end_date: today });
  }
  return candidates.filter((p) => !has(p));
}


/** First month-end the cash history covers. */
export const MONTH_END_HISTORY_START = "2025-01-31";
/** Missed month-ends a scheduled run picks up, beside the previous month-end. */
export const CATCH_UP_PER_RUN = 3;

/** Every month-end from the month of `from` through `through`, oldest first. */
export function monthEndsBetween(from: string, through: string): string[] {
  const out: string[] = [];
  let [year, month] = from.split("-").map(Number);
  for (;;) {
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    if (end > through) return out;
    out.push(end);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
}

/** True when the row is a month-end balance sheet taken after that month closed. */
export function isClosedMonthEnd(
  row: StoredBalanceSheet,
  monthEnd: string,
  timeZone: string = BUSINESS_TIME_ZONE,
): boolean {
  if (row.period_end !== monthEnd || !row.synced_at) return false;
  const syncedAt = new Date(row.synced_at);
  return !Number.isNaN(syncedAt.getTime()) && localDate(syncedAt, timeZone) > monthEnd;
}

/**
 * Closed month-ends since `from` that still have no balance sheet taken after
 * the month closed, oldest first. `dates` is cut to `limit`; `remaining`
 * counts the ones left for a later run.
 */
export function planMonthEndBackfill(
  now: Date,
  stored: StoredBalanceSheet[],
  from: string = MONTH_END_HISTORY_START,
  limit: number = Number.POSITIVE_INFINITY,
  timeZone: string = BUSINESS_TIME_ZONE,
): { dates: string[]; remaining: number } {
  const lastClosed = previousMonthEnd(localDate(now, timeZone));
  const missing = monthEndsBetween(from, lastClosed).filter(
    (monthEnd) => !stored.some((row) => isClosedMonthEnd(row, monthEnd, timeZone)),
  );
  const dates = missing.slice(0, Math.max(0, limit));
  return { dates, remaining: missing.length - dates.length };
}

/** Months before the current one whose P&L is refreshed, as late bookkeeping changes them. */
export const PNL_PRIOR_MONTHS = 3;

export interface PnlPeriod {
  start_date: string;
  end_date: string;
}

const isoDate = (year: number, monthIndex: number, day: number) =>
  new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);

/**
 * Full calendar months from `fromMonth` through `throughMonth` (YYYY-MM),
 * followed by every full calendar quarter those months fall in.
 */
export function pnlPeriodsBetween(fromMonth: string, throughMonth: string): PnlPeriod[] {
  const months: PnlPeriod[] = [];
  const quarters = new Map<string, PnlPeriod>();
  let [year, month] = fromMonth.split("-").map(Number);
  for (;;) {
    if (`${year}-${String(month).padStart(2, "0")}` > throughMonth) break;
    months.push({ start_date: isoDate(year, month - 1, 1), end_date: isoDate(year, month, 0) });
    const first = Math.floor((month - 1) / 3) * 3;
    const quarter = { start_date: isoDate(year, first, 1), end_date: isoDate(year, first + 3, 0) };
    quarters.set(quarter.start_date, quarter);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  return [...months, ...quarters.values()];
}

/** The daily P&L refresh: the current month, the months before it, and their quarters. */
export function planPnlPeriods(now: Date, timeZone: string = BUSINESS_TIME_ZONE): PnlPeriod[] {
  const current = localDate(now, timeZone).slice(0, 7);
  const [year, month] = current.split("-").map(Number);
  const from = isoDate(year, month - 1 - PNL_PRIOR_MONTHS, 1).slice(0, 7);
  return pnlPeriodsBetween(from, current);
}

/** Periods with no snapshot among `stored`, i.e. rows fetched during this run. */
export function missingPnlPeriods(
  wanted: PnlPeriod[],
  stored: Array<{ period_start: string | null; period_end: string | null }>,
): PnlPeriod[] {
  return wanted.filter(
    (p) => !stored.some((row) => row.period_start === p.start_date && row.period_end === p.end_date),
  );
}

/** The weekly history refresh: January of the prior calendar year through the current month. */
export function pnlHistoryRange(now: Date, timeZone: string = BUSINESS_TIME_ZONE): PnlRange {
  const through = localDate(now, timeZone).slice(0, 7);
  return { from: `${Number(through.slice(0, 4)) - 1}-01`, through };
}

export interface PnlRange {
  from: string;
  through: string;
}

/** The range cut at calendar quarters, oldest first; each batch is one `pnl` from/through. */
export function pnlBatches({ from, through }: PnlRange): PnlRange[] {
  const batches = new Map<string, PnlRange>();
  for (const month of pnlPeriodsBetween(from, through)) {
    // pnlPeriodsBetween also returns quarters; their first month is already listed.
    const key = month.start_date.slice(0, 7);
    const quarter = `${key.slice(0, 4)}-${Math.floor((Number(key.slice(5)) - 1) / 3)}`;
    const batch = batches.get(quarter);
    if (!batch) batches.set(quarter, { from: key, through: key });
    else if (key > batch.through) batch.through = key;
  }
  return [...batches.values()];
}

/** A scheduled history run skips a quarter refreshed within this many days. */
export const PNL_HISTORY_MAX_AGE_DAYS = 6;

/**
 * Batches that still have a period not refreshed lately. When there are any,
 * the newest batch runs last, so the latest stored P&L stays the current one.
 */
export function pendingPnlBatches(
  batches: PnlRange[],
  refreshed: Array<{ period_start: string | null; period_end: string | null }>,
): PnlRange[] {
  const pending = batches.filter(
    (b) => missingPnlPeriods(pnlPeriodsBetween(b.from, b.through), refreshed).length > 0,
  );
  const newest = batches[batches.length - 1];
  if (pending.length && pending[pending.length - 1] !== newest) pending.push(newest);
  return pending;
}
