import { describe, expect, it } from 'vitest';
import { buildFinanceWeeklyBalance, clampWeeksFuture, pickForwardWeeks } from '../financeWeeklyBalanceCore';
import { forwardWeeks } from '../accountBreakdown';
import type { ScheduledCashFlow } from '../scheduledCashFlows';

const scheduled: ScheduledCashFlow = {
  id: 'retainer', company_id: 'test-company', account: '5LCA 2681', category: 'Retainers',
  amount: 1000, flow_type: 'cash_in', frequency_type: 'one_time',
  start_date: '2027-01-29', end_date: '2027-01-29',
  frequency_config: { one_time_date: '2027-01-29' }, notes: null,
};

describe('Cash Flow rolling horizon', () => {
  it('supplies the current week plus 12 future weeks without scheduled items', () => {
    const result = buildFinanceWeeklyBalance({ combinedScheduledItems: [], weeklyOverrides: {}, todayISO: '2026-12-28' });
    const weeks = forwardWeeks(result.weeklyWithScheduled, 12, '2026-12-28');
    expect(weeks).toHaveLength(13);
    expect(weeks[0].weekEnding).toBe('2027-01-01');
    expect(weeks[12].weekEnding).toBe('2027-03-26');
    expect(forwardWeeks(result.weeklyWithScheduled, 8, '2026-12-28')).toHaveLength(9);
    expect(pickForwardWeeks(result, 12, '2026-12-28')).toHaveLength(12);
  });

  it.each(['2027-01-01', '2027-01-02'])('keeps Friday/Saturday boundaries at %s', todayISO => {
    const result = buildFinanceWeeklyBalance({ combinedScheduledItems: [], weeklyOverrides: {}, todayISO });
    const weeks = forwardWeeks(result.weeklyWithScheduled, 12, todayISO);
    expect(weeks).toHaveLength(13);
    expect(weeks[0].weekEnding).toBe(todayISO === '2027-01-01' ? '2027-01-01' : '2027-01-08');
  });

  it('preserves every previously generated week, including cash overrides', () => {
    const inputs = {
      combinedScheduledItems: [scheduled],
      weeklyOverrides: { '2027-01-02': { beginningCash: 6000 }, '2027-01-16': { endingCash: 8000 } },
    };
    // The earlier anchor reproduces the old Jan 29 horizon (latest entry).
    const before = buildFinanceWeeklyBalance({ ...inputs, todayISO: '2026-09-01' });
    const after = buildFinanceWeeklyBalance({ ...inputs, todayISO: '2026-12-28' });
    expect(before.weeklyWithScheduled['2027-01-30']).toBeUndefined();
    for (const key of before.sortedKeys) {
      expect(after.rawWeekly[key]).toEqual(before.rawWeekly[key]);
      expect(after.weeklyWithScheduled[key]).toEqual(before.weeklyWithScheduled[key]);
    }
    const lastExisting = before.weeklyWithScheduled['2027-01-23'];
    const newWeek = after.weeklyWithScheduled['2027-01-30'];
    expect(newWeek['BEGINNING CASH']).toBe(lastExisting['ENDING CASH']);
    expect(newWeek['ENDING CASH']).toBe(lastExisting['ENDING CASH']);
    expect(newWeek['NET CHANGE']).toBe(0);
  });

  it('keeps later scheduled weeks available rather than truncating source data', () => {
    const later = { ...scheduled, start_date: '2027-04-30', end_date: '2027-04-30', frequency_config: { one_time_date: '2027-04-30' } };
    const result = buildFinanceWeeklyBalance({ combinedScheduledItems: [later], weeklyOverrides: {}, todayISO: '2026-12-28' });
    expect(result.weeklyWithScheduled['2027-04-24']['TOTAL RECEIPTS']).toBe(1000);
    expect(forwardWeeks(result.weeklyWithScheduled, clampWeeksFuture(40), '2026-12-28')).toHaveLength(13);
  });

  it.each([[8, 8], [12, 12], [20, 12], [-1, 0], [0, 0], [2.5, 2], [NaN, 0]])('clamps %s future weeks to %s', (input, expected) => {
    expect(clampWeeksFuture(input)).toBe(expected);
  });
});