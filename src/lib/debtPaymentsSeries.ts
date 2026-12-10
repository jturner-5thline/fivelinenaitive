// Monthly / quarterly loan payment totals for the Insights "Monthly Debt
// Payments" chart. Read-only: it expands the Finance cash flow schedules with
// the same occurrence and amount rules the Finance page uses
// (generateOccurrences + getOccurrenceAmount) and never writes anything.
import {
  generateOccurrences,
  getOccurrenceAmount,
  type ScheduledCashFlow,
} from '@/components/cashflow/scheduledCashFlows';

export const DEBT_PAYMENT_CATEGORY = 'Loan Payments';
export const UNNAMED_LOAN = 'Unnamed loan';

export type DebtPaymentView = 'month' | 'quarter';

export interface DebtPaymentBucket {
  label: string;
  start: Date;
  end: Date;
}

/** One chart row: `label`, `total`, and one numeric key per loan name. */
export type DebtPaymentRow = { label: string; total: number } & Record<string, number | string>;

export interface DebtPaymentSeries {
  rows: DebtPaymentRow[];
  /** Loan names, largest total first — the stack order and the legend. */
  loans: string[];
}

function parseLocalDate(s: string): Date {
  return new Date(s.slice(0, 10) + 'T00:00:00');
}

/** 12 calendar months, or 6 calendar quarters, ending at the period that contains `anchorEnd`. */
export function buildDebtPaymentBuckets(anchorEnd: string, view: DebtPaymentView): DebtPaymentBucket[] {
  const anchor = parseLocalDate(anchorEnd);
  if (Number.isNaN(anchor.getTime())) return [];
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  if (view === 'quarter') {
    const lastQuarterStartMonth = Math.floor(m / 3) * 3;
    return Array.from({ length: 6 }, (_, i) => {
      const start = new Date(y, lastQuarterStartMonth - (5 - i) * 3, 1);
      const end = new Date(start.getFullYear(), start.getMonth() + 3, 0);
      const q = Math.floor(start.getMonth() / 3) + 1;
      return { label: `Q${q} ${String(start.getFullYear()).slice(2)}`, start, end };
    });
  }
  return Array.from({ length: 12 }, (_, i) => {
    const start = new Date(y, m - (11 - i), 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    return {
      label: start.toLocaleString('en-US', { month: 'short', year: '2-digit' }),
      start,
      end,
    };
  });
}

export function isDebtPaymentSchedule(entry: Pick<ScheduledCashFlow, 'category' | 'flow_type'>): boolean {
  return entry.category === DEBT_PAYMENT_CATEGORY && entry.flow_type === 'cash_out';
}

export function loanNameOf(entry: Pick<ScheduledCashFlow, 'notes'>): string {
  const name = (entry.notes ?? '').trim();
  return name || UNNAMED_LOAN;
}

export function computeDebtPaymentSeries(
  entries: ScheduledCashFlow[],
  anchorEnd: string | null | undefined,
  view: DebtPaymentView,
): DebtPaymentSeries {
  if (!anchorEnd) return { rows: [], loans: [] };
  const buckets = buildDebtPaymentBuckets(anchorEnd, view);
  if (buckets.length === 0) return { rows: [], loans: [] };
  const rows: DebtPaymentRow[] = buckets.map((b) => ({ label: b.label, total: 0 }));
  const loanTotals = new Map<string, number>();
  const rangeStart = buckets[0].start;
  const rangeEnd = buckets[buckets.length - 1].end;

  for (const entry of entries || []) {
    if (!isDebtPaymentSchedule(entry)) continue;
    const loan = loanNameOf(entry);
    for (const occ of generateOccurrences(entry, rangeStart, rangeEnd)) {
      const d = parseLocalDate(occ);
      const idx = buckets.findIndex((b) => d >= b.start && d <= b.end);
      if (idx < 0) continue;
      const amount = getOccurrenceAmount(entry, occ);
      if (!amount) continue;
      const row = rows[idx];
      row[loan] = (Number(row[loan]) || 0) + amount;
      row.total += amount;
      loanTotals.set(loan, (loanTotals.get(loan) || 0) + amount);
    }
  }

  const loans = [...loanTotals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name]) => name);
  // Every row carries every loan so stacked bars and tooltips never see gaps.
  for (const row of rows) for (const loan of loans) if (row[loan] == null) row[loan] = 0;
  return { rows, loans };
}
