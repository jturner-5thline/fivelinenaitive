import { describe, expect, it } from 'vitest';
import {
  DEBT_ENTRY_ROWS, DEBT_ROWS, DEBT_TOTAL_ROWS, calculatedDebtService, debtMetricKey, debtPeriodValue, debtServiceByMonth, resolveDebtService, type DebtGet,
} from './debtSchedule';
import { isScenarioMetricKey, scenarioForMetricKey } from '@/lib/planScenario';

const get = (cells: Record<string, number>): DebtGet => (row, month) => cells[`${row}|${month}`];
const at = (rows: Record<string, number>, month = '2027-01') => get(Object.fromEntries(Object.entries(rows).map(([k, v]) => [`${k}|${month}`, v])));

const ITEMS = ['amex-loc', 'headway', 'mt-loc', 'revenued-sbg', 'sba-loan', 'jt-note', 'jm-note', 'scott-w-note'];

describe('Debt Schedule rows', () => {
  it('lists the items in order with the entered rows of each', () => {
    expect(DEBT_ROWS.map((r) => r.key)).toEqual([
      ...ITEMS.flatMap((i) => [`${i}-balance`, `${i}-payments`]),
      'credit-cards-balance', 'credit-cards-payments', 'credit-cards-expense-payments', 'credit-cards-additional-payments',
      'employee-backpay-balance', 'employee-backpay-payments',
      ...['niki', 'flor', 'paz', 'scott'].flatMap((p) => [`${p}-backpay-balance`, `${p}-backpay-payments`]),
      'total-debt-balance', 'total-debt-payments',
    ]);
    expect(DEBT_ENTRY_ROWS).toHaveLength(27);
  });
  it('totals each of the 10 items once, with Credit Cards and Employee Backpay counted through their own totals', () => {
    expect(DEBT_TOTAL_ROWS[0].sumOf).toEqual([...ITEMS.map((i) => `${i}-balance`), 'credit-cards-balance', 'employee-backpay-balance']);
    expect(DEBT_TOTAL_ROWS[1].sumOf).toEqual([...ITEMS.map((i) => `${i}-payments`), 'credit-cards-payments', 'employee-backpay-payments']);
  });
});

describe('Debt Schedule totals', () => {
  const cells = at({
    'sba-loan-balance': 1000, 'sba-loan-payments': 100, 'credit-cards-balance': 500, 'credit-cards-expense-payments': 40, 'credit-cards-additional-payments': 60,
    'niki-backpay-balance': 10, 'flor-backpay-balance': 20, 'paz-backpay-balance': 30, 'scott-backpay-balance': 40,
    'niki-backpay-payments': 1, 'flor-backpay-payments': 2, 'paz-backpay-payments': 3, 'scott-backpay-payments': 4,
  });
  const value = (row: string) => debtPeriodValue(row, '2027-01', cells);
  it('adds Credit Cards payments and the four backpay people without double counting', () => {
    expect(value('credit-cards-payments')).toBe(100);
    expect(value('employee-backpay-balance')).toBe(100);
    expect(value('employee-backpay-payments')).toBe(10);
    expect(value('total-debt-balance')).toBe(1600); // 1000 SBA + 500 cards + 100 backpay
    expect(value('total-debt-payments')).toBe(210); // 100 SBA + 100 cards + 10 backpay
  });
  it('ignores blanks and stays blank only when every input is blank; a paid-off 0 is a value', () => {
    expect(debtPeriodValue('total-debt-balance', '2027-02', cells)).toBeNull();
    expect(debtPeriodValue('credit-cards-payments', '2027-01', at({ 'credit-cards-additional-payments': 5 }))).toBe(5);
    expect(debtPeriodValue('total-debt-balance', '2027-01', at({ 'headway-balance': 0 }))).toBe(0);
  });
  it('shows a quarter as the last month for balances and the sum of entered months for payments', () => {
    const q = get({ 'headway-balance|2027-01': 900, 'headway-balance|2027-03': 700, 'headway-payments|2027-01': 100, 'headway-payments|2027-03': 50, 'headway-balance|2027-05': 1 });
    expect(debtPeriodValue('headway-balance', '2027-Q1', q)).toBe(700);
    expect(debtPeriodValue('headway-payments', '2027-Q1', q)).toBe(150);
    expect(debtPeriodValue('total-debt-balance', '2027-Q1', q)).toBe(700);
    expect(debtPeriodValue('total-debt-payments', '2027-Q1', q)).toBe(150);
    expect(debtPeriodValue('headway-balance', '2027-Q2', q)).toBeNull(); // June is blank
  });
});

describe('Debt Service', () => {
  it('is Total Debt Payments less the card expense payments', () => {
    expect(calculatedDebtService('2027-01', at({ 'amex-loc-payments': 300, 'credit-cards-expense-payments': 40, 'credit-cards-additional-payments': 60 }))).toBe(360);
  });
  it('is only calculated once a payment is entered: balances alone do not count', () => {
    expect(calculatedDebtService('2027-01', at({ 'amex-loc-balance': 300 }))).toBeNull();
    expect(calculatedDebtService('2027-01', at({ 'amex-loc-payments': 0 }))).toBe(0);
    expect(calculatedDebtService('2027-01', at({ 'credit-cards-expense-payments': 25 }))).toBe(0);
  });
  it('shows the override, then the calculated value, then the saved value', () => {
    expect(resolveDebtService(9, 100, 4200)).toEqual({ value: 9, source: 'override', calculated: 100, override: 9 });
    expect(resolveDebtService(undefined, 100, 4200)).toEqual({ value: 100, source: 'calculated', calculated: 100, override: null });
    expect(resolveDebtService(null, null, 4200)).toEqual({ value: 4200, source: 'saved', calculated: null, override: null });
    expect(resolveDebtService(null, null, null)).toEqual({ value: null, source: null, calculated: null, override: null });
  });
  it('treats an override of 0 and a calculated 0 as real values', () => {
    expect(resolveDebtService(0, 100, 4200)).toMatchObject({ value: 0, source: 'override' });
    expect(resolveDebtService(null, 0, 4200)).toMatchObject({ value: 0, source: 'calculated' });
  });
  it('resolves every month from stored rows without touching them', () => {
    const rows = [
      { metric_key: 'plan:financials:firm:debt-service', period_month: '2027-01', target_value: 4200 },
      { metric_key: 'plan:financials:firm:debt-service', period_month: '2027-02', target_value: 4200 },
      { metric_key: 'plan:financials:firm:debt-service-override', period_month: '2027-03', target_value: 0 },
      { metric_key: debtMetricKey('jt-note-payments'), period_month: '2027-02', target_value: 70 },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-04', target_value: 1 },
    ];
    const copy = structuredClone(rows);
    expect([...debtServiceByMonth(rows)].map(([m, c]) => [m, c.value, c.source])).toEqual([['2027-01', 4200, 'saved'], ['2027-02', 70, 'calculated'], ['2027-03', 0, 'override']]);
    expect(rows).toEqual(copy);
  });
});

describe('Debt Schedule plans', () => {
  it('stores every cell and the override per plan, while the other firm rows stay shared', () => {
    for (const key of [debtMetricKey('amex-loc-balance'), 'plan:financials:firm:debt-service-override']) {
      expect(isScenarioMetricKey(key)).toBe(true);
      expect(scenarioForMetricKey(key, 'reach')).toBe('reach');
    }
    for (const key of ['opex-core', 'opex-discretionary', 'debt-service', 'partner-comp']) expect(scenarioForMetricKey(`plan:financials:firm:${key}`, 'reach')).toBe('operating');
  });
});
