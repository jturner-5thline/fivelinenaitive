import { describe, expect, it, vi } from 'vitest';
import { cashByMonth, collectedPerHour, dealCollectionBreakdown, fetchAllPages, trailing12Sum } from './collectedRevenue';

// TNT Holding Group invoice #1269: $30,000 invoiced, $7,500 written off, $9,500 outstanding, remainder cash.
const TNT = { invoice_count: 1, invoiced: 30000, collected: 13000, written_off_or_credited: 7500, outstanding: 9500, overdue: 9500 };

describe('cashByMonth', () => {
  it('dates cash by payment month, keeps write-offs out of cash and skips rows without a payment date', () => {
    const out = cashByMonth([
      { paid_date: '2026-10-02', cash_amt: 5000, noncash_amt: 0 },
      { paid_date: '2026-11-06', cash_amt: '8000', noncash_amt: 0 },
      { paid_date: '2026-11-30', cash_amt: 0, noncash_amt: 7500 },
      { paid_date: null, cash_amt: 999, noncash_amt: 999 },
    ]);
    expect(out.cash).toEqual({ '2026-10': 5000, '2026-11': 8000 });
    expect(out.nonCash).toEqual({ '2026-10': 0, '2026-11': 7500 });
  });
});

describe('trailing12Sum', () => {
  it('sums the 12 months ending at the anchor month across a year boundary', () => {
    const byMonth = { '2025-12': 1, '2026-01': 10, '2026-12': 100, '2027-01': 1000 };
    expect(trailing12Sum(byMonth, 2026, 11)).toBe(110);
    expect(trailing12Sum(byMonth, 2026, 10)).toBe(11);
  });
});

describe('fetchAllPages', () => {
  it('requests 500-row pages until a short page arrives', async () => {
    const page = vi.fn(async (from: number, to: number) => Array.from({ length: from === 0 ? 500 : 3 }, (_, i) => from + i + to * 0));
    const rows = await fetchAllPages(page);
    expect(rows).toHaveLength(503);
    expect(page.mock.calls).toEqual([[0, 499], [500, 999]]);
  });
});

describe('collectedPerHour', () => {
  it('divides collected cash by hours', () => expect(collectedPerHour(TNT, 100)).toBe(130));
  it('is unavailable without confirmed invoice links or hours', () => {
    expect(collectedPerHour(null, 100)).toBeNull();
    expect(collectedPerHour({ ...TNT, invoice_count: 0 }, 100)).toBeNull();
    expect(collectedPerHour(TNT, 0)).toBeNull();
  });
});

describe('dealCollectionBreakdown', () => {
  it('splits the TNT invoice into cash, write-off and outstanding, with the rest of the fee not yet invoiced', () => {
    const b = dealCollectionBreakdown(50000, TNT);
    expect(b).toMatchObject({ collected: 13000, writtenOff: 7500, outstanding: 9500, overdue: 9500, notYetInvoiced: 20000, exceedsFee: false });
    expect(b.pctOfFeeCollected).toBe(26);
    expect(b.segments.map((s) => [s.key, s.amount])).toEqual([
      ['collected', 13000], ['writtenOff', 7500], ['outstanding', 0], ['overdue', 9500], ['notYetInvoiced', 20000],
    ]);
    expect(b.segments.reduce((s, x) => s + x.amount, 0)).toBe(50000);
    expect(b.segments.reduce((s, x) => s + x.widthPct, 0)).toBeCloseTo(100);
  });
  it('flags invoices above the fee and keeps the bar at full width', () => {
    const b = dealCollectionBreakdown(20000, TNT);
    expect(b.exceedsFee).toBe(true);
    expect(b.notYetInvoiced).toBe(0);
    expect(b.segments.reduce((s, x) => s + x.widthPct, 0)).toBeCloseTo(100);
  });
});
