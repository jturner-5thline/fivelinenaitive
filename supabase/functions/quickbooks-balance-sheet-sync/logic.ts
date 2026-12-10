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
