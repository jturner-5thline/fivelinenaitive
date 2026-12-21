/**
 * Collected (cash-basis) revenue helpers for the flag-gated
 * "Collected Revenue per Deal Hour" metric. Read-only: figures come from the
 * `invoice_cash_applications_v` and `deal_collected_revenue_v` views.
 * Collected = cash actually applied from payments, never invoice total − balance.
 */

export const COLLECTED_REVENUE_FLAG = 'collected_revenue_per_hour';
export const CASH_PAGE_SIZE = 500;
export const INVOICE_LINK_REVIEW_PATH = '/insights?dashboard=sales-bd-page&bd_view=invoices';

export interface CashApplicationRow {
  paid_date: string | null;
  cash_amt: number | string | null;
  noncash_amt: number | string | null;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Reads every page; stops on a short or empty page. */
export async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => Promise<T[]>,
  pageSize: number = CASH_PAGE_SIZE,
): Promise<T[]> {
  const out: T[] = [];
  for (;;) {
    const page = await fetchPage(out.length, out.length + pageSize - 1);
    out.push(...page);
    if (page.length < pageSize) return out;
  }
}

/** Cash and non-cash (write-off / credit) totals per payment month; rows without a payment date are skipped. */
export function cashByMonth(rows: CashApplicationRow[]) {
  const cash: Record<string, number> = {};
  const nonCash: Record<string, number> = {};
  for (const r of rows) {
    if (!r.paid_date) continue;
    const k = r.paid_date.slice(0, 7);
    cash[k] = (cash[k] ?? 0) + num(r.cash_amt);
    nonCash[k] = (nonCash[k] ?? 0) + num(r.noncash_amt);
  }
  return { cash, nonCash };
}

/** Sum of the 12 months ending at (and including) `year`/`monthIndex`. */
export function trailing12Sum(byMonth: Record<string, number>, year: number, monthIndex: number): number {
  let total = 0;
  for (let j = 0; j < 12; j++) {
    const d = new Date(year, monthIndex - j, 1);
    total += byMonth[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`] ?? 0;
  }
  return total;
}

export interface DealCollectedRow {
  invoice_count: number | string | null;
  invoiced: number | string | null;
  collected: number | string | null;
  written_off_or_credited: number | string | null;
  outstanding: number | string | null;
  overdue: number | string | null;
}

/** Collected ÷ hours; null (shown as "—") without confirmed invoice links or hours. */
export function collectedPerHour(row: DealCollectedRow | null | undefined, totalHours: number): number | null {
  if (!row || num(row.invoice_count) <= 0 || !(totalHours > 0)) return null;
  return num(row.collected) / totalHours;
}

export type CollectionSegmentKey = 'collected' | 'writtenOff' | 'outstanding' | 'overdue' | 'notYetInvoiced';

export interface CollectionBreakdown {
  invoiced: number;
  collected: number;
  writtenOff: number;
  /** All unpaid invoice balance, overdue included. */
  outstanding: number;
  overdue: number;
  notYetInvoiced: number;
  exceedsFee: boolean;
  pctOfFeeCollected: number | null;
  /** Bar segments in display order; widths sum to 100 when there is anything to show. */
  segments: Array<{ key: CollectionSegmentKey; amount: number; widthPct: number }>;
}

/**
 * Fee collection picture for one deal. The bar adds up to the total fee;
 * when invoices exceed the fee it is scaled to the invoiced amount instead.
 */
export function dealCollectionBreakdown(totalFee: number, row: DealCollectedRow): CollectionBreakdown {
  const invoiced = num(row.invoiced);
  const collected = Math.max(0, num(row.collected));
  const writtenOff = Math.max(0, num(row.written_off_or_credited));
  const outstanding = Math.max(0, num(row.outstanding));
  const overdue = Math.min(outstanding, Math.max(0, num(row.overdue)));
  const notYetInvoiced = Math.max(0, totalFee - invoiced);
  const parts: Array<{ key: CollectionSegmentKey; amount: number }> = [
    { key: 'collected', amount: collected },
    { key: 'writtenOff', amount: writtenOff },
    { key: 'outstanding', amount: outstanding - overdue },
    { key: 'overdue', amount: overdue },
    { key: 'notYetInvoiced', amount: notYetInvoiced },
  ];
  const base = parts.reduce((s, p) => s + p.amount, 0);
  return {
    invoiced,
    collected,
    writtenOff,
    outstanding,
    overdue,
    notYetInvoiced,
    exceedsFee: invoiced > totalFee,
    pctOfFeeCollected: totalFee > 0 ? (collected / totalFee) * 100 : null,
    segments: parts.map((p) => ({ ...p, widthPct: base > 0 ? (p.amount / base) * 100 : 0 })),
  };
}
