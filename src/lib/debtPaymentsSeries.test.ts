import { describe, it, expect } from 'vitest';
import type { ScheduledCashFlow } from '@/components/cashflow/scheduledCashFlows';
import { buildDebtPaymentBuckets, computeDebtPaymentSeries } from './debtPaymentsSeries';

const loan = (o: Partial<ScheduledCashFlow> & { id: string }): ScheduledCashFlow => ({
  company_id: 'c', account: 'Operating Acc. 8630', category: 'Loan Payments', amount: 0,
  frequency_type: 'monthly_day', frequency_config: {}, flow_type: 'cash_out',
  start_date: null, end_date: null, notes: null, ...o,
});

// Mirrors the shape of the real schedules (amounts as stored on 2026-12-10).
const schedules: ScheduledCashFlow[] = [
  loan({ id: 'amex', notes: 'Amex Loan', amount: 5314, start_date: '2026-05-12',
    frequency_config: { day_of_month: 23, amount_overrides: { '2026-07-23': 4472, '2026-08-23': 4836 }, date_overrides: { '2026-10-23': '2026-10-26' } } }),
  loan({ id: 'headway', notes: 'Headway', amount: 5469, start_date: '2026-05-12', frequency_config: { day_of_month: 29 } }),
  loan({ id: 'jm', notes: 'JM Loan', amount: 1296, start_date: '2026-10-22', frequency_config: { day_of_month: 6 } }),
  loan({ id: 'lc', notes: 'Lending Club', amount: 1368, start_date: '2026-05-09',
    frequency_config: { day_of_month: 9, excluded_dates: ['2026-08-09', '2026-09-09', '2026-10-09'], date_overrides: { '2026-11-09': '2026-11-06' } } }),
  loan({ id: 'sba1', notes: 'SBA Loan', amount: 188, start_date: '2026-05-27', frequency_config: { day_of_month: 27 } }),
  loan({ id: 'sba2', notes: 'SBA Loan', amount: 4564, start_date: '2026-05-02', frequency_config: { day_of_month: 2 } }),
  loan({ id: 'sbg', notes: 'SBG Loan Payment', amount: 900, frequency_type: 'weekly', start_date: '2026-08-12', end_date: '2027-01-29',
    frequency_config: { day_of_week: 5, amount_overrides: { '2026-12-04': 1150, '2026-12-18': 1000 } } }),
  loan({ id: 'sw', notes: '2 SW Note Payments', amount: 11000, frequency_type: 'one_time', start_date: '2026-07-10', frequency_config: { one_time_date: '2026-07-10' } }),
];

const row = (s: ReturnType<typeof computeDebtPaymentSeries>, label: string) => s.rows.find((r) => r.label === label)!;

describe('buildDebtPaymentBuckets', () => {
  it('month view is the 12 months ending at the period end', () => {
    const b = buildDebtPaymentBuckets('2027-02-28', 'month');
    expect(b.map((x) => x.label)).toEqual(['Mar 26', 'Apr 26', 'May 26', 'Jun 26', 'Jul 26', 'Aug 26', 'Sep 26', 'Oct 26', 'Nov 26', 'Dec 26', 'Jan 27', 'Feb 27']);
  });
  it('quarter view is 6 quarters ending at the period end', () => {
    const b = buildDebtPaymentBuckets('2027-03-31', 'quarter');
    expect(b.map((x) => x.label)).toEqual(['Q4 25', 'Q1 26', 'Q2 26', 'Q3 26', 'Q4 26', 'Q1 27']);
  });
});

describe('computeDebtPaymentSeries', () => {
  const s = computeDebtPaymentSeries(schedules, '2027-02-28', 'month');

  it('stacks January 2027 by loan, merging schedules that share a loan name', () => {
    const jan = row(s, 'Jan 27');
    expect(jan['Amex Loan']).toBe(5314);
    expect(jan['Headway']).toBe(5469);
    expect(jan['JM Loan']).toBe(1296);
    expect(jan['Lending Club']).toBe(1368);
    expect(jan['SBA Loan']).toBe(188 + 4564);
    expect(jan['SBG Loan Payment']).toBe(5 * 900); // five Fridays, Jan 1–29
    expect(jan.total).toBe(22699);
  });

  it('February 2027 drops by exactly the SBG payment, which has ended', () => {
    const jan = row(s, 'Jan 27');
    const feb = row(s, 'Feb 27');
    expect(feb['SBG Loan Payment']).toBe(0);
    expect(jan.total - feb.total).toBe(4500);
  });

  it('honours excluded dates, moved dates and one-off amounts', () => {
    expect(row(s, 'Aug 26')['Lending Club']).toBe(0); // excluded
    expect(row(s, 'Nov 26')['Lending Club']).toBe(1368); // moved within the month, counted once
    expect(row(s, 'Jul 26')['Amex Loan']).toBe(4472); // amount override
    expect(row(s, 'Oct 26')['Amex Loan']).toBe(5314); // date moved, same month
    expect(row(s, 'Dec 26')['SBG Loan Payment']).toBe(1150 + 900 + 1000 + 900);
    expect(row(s, 'Jul 26')['2 SW Note Payments']).toBe(11000); // one-time
  });

  it('counts a payment moved across a month boundary in its new month only', () => {
    const moved = [loan({ id: 'x', notes: 'X', amount: 100, start_date: '2026-01-01', frequency_config: { day_of_month: 30, date_overrides: { '2026-11-30': '2026-12-01' } } })];
    const r = computeDebtPaymentSeries(moved, '2026-12-31', 'month');
    expect(row(r, 'Nov 26').X).toBe(0);
    expect(row(r, 'Dec 26').X).toBe(200);
  });

  it('ignores other categories and cash-in rows, and labels loans without notes', () => {
    const r = computeDebtPaymentSeries([
      loan({ id: 'a', notes: 'Payroll', category: 'Payroll Expense', amount: 999, frequency_config: { day_of_month: 1 } }),
      loan({ id: 'b', notes: 'Proceeds', flow_type: 'cash_in', amount: 999, frequency_config: { day_of_month: 1 } }),
      loan({ id: 'c', notes: '  ', amount: 10, frequency_config: { day_of_month: 1 } }),
    ], '2026-12-31', 'month');
    expect(r.loans).toEqual(['Unnamed loan']);
    expect(row(r, 'Dec 26').total).toBe(10);
  });

  it('sums by quarter in quarter view', () => {
    const q = computeDebtPaymentSeries(schedules, '2027-03-31', 'quarter');
    expect(q.rows).toHaveLength(6);
    const q1 = row(q, 'Q1 27');
    expect(q1['SBG Loan Payment']).toBe(4500);
    expect(q1.total).toBe(22699 + 18199 * 2);
    expect(row(q, 'Q4 25').total).toBe(0);
  });

  it('returns nothing without a period end', () => {
    expect(computeDebtPaymentSeries(schedules, null, 'month')).toEqual({ rows: [], loans: [] });
  });
});
