import { describe, it, expect } from 'vitest';
import { formatFinancial, parseFinancialInput, financialPeriods, financialMetricKey } from './financialsPlan';

describe('financials plan', () => {
  it('formats currency like $#,##0', () => {
    expect(formatFinancial(163038, 'currency')).toBe('$163,038');
    expect(formatFinancial(-603.67, 'currency')).toBe('-$604');
  });
  it('formats percent like 0%', () => {
    expect(formatFinancial(82.1, 'percent')).toBe('82%');
  });
  it('parses typed values and blanks', () => {
    expect(parseFinancialInput('$1,250')).toBe(1250);
    expect(parseFinancialInput('-19%')).toBe(-19);
    expect(parseFinancialInput('')).toBeNull();
    expect(() => parseFinancialInput('abc')).toThrow();
  });
  it('builds monthly and quarterly periods', () => {
    expect(financialPeriods(2028, 'quarterly').map((p) => p.key)).toEqual(['2028-Q1', '2028-Q2', '2028-Q3', '2028-Q4']);
    expect(financialPeriods(2027, 'monthly')[11].key).toBe('2027-12');
    expect(financialPeriods(2027, 'monthly')[0].label).toBe('Jan-27');
    expect(financialMetricKey('finserv', 'revenue')).toBe('plan:financials:finserv:revenue');
  });
});

import { financialRowsFor } from './financialsPlan';
describe('financial rows per segment', () => {
  it('includes Tech and TTM per-head rows', () => {
    expect(financialRowsFor('tech').map((r) => r.label)).toContain('TTM Operating Cashflow/Head');
    expect(financialRowsFor('consolidated')[10].label).toBe('TTM Avg Headcount');
    expect(financialRowsFor('debt').some((r) => r.key === 'ttm-avg-headcount')).toBe(false);
  });
});

import { computeTtmSum, trailingPeriods } from './financialsPlan';
describe('calculated TTM sums', () => {
  it('Jan 2027 sums Feb 2026 through Jan 2027', () => {
    const t = trailingPeriods('2027-01');
    expect(t[0]).toBe('2026-02'); expect(t[11]).toBe('2027-01'); expect(t).toHaveLength(12);
    expect(computeTtmSum(() => 100, '2027-01')).toBe(1200);
  });
  it('2027-Q1 sums 2026-Q2 through 2027-Q1', () => {
    expect(trailingPeriods('2027-Q1')).toEqual(['2026-Q2', '2026-Q3', '2026-Q4', '2027-Q1']);
  });
  it('shows nothing for 2026 periods', () => {
    expect(computeTtmSum(() => 100, '2026-12')).toBeNull();
  });
});

import { FINANCIAL_SEGMENTS, deriveQuarterValue, quarterMonths, liveLink, FINANCIAL_TTM_SUM_ROWS, FINANCIAL_TTM_ROWS } from './financialsPlan';
describe('Cashflow from Ops and Ending Cash Balance rows', () => {
  it('sit directly after Margin % in every section, in order', () => {
    for (const s of FINANCIAL_SEGMENTS) {
      const keys = financialRowsFor(s.key, 'base').map((r) => r.key);
      expect(keys.slice(keys.indexOf('margin-pct'))).toEqual(['margin-pct', 'cashflow-from-ops', 'ending-cash-balance', ...(s.key === 'consolidated' ? ['adjusted-free-cash-balance'] : [])]);
    }
    expect(financialMetricKey('tech', 'cashflow-from-ops')).toBe('plan:financials:tech:cashflow-from-ops');
  });
  it('have no TTM rows', () => {
    expect([...FINANCIAL_TTM_SUM_ROWS.map((r) => r.source), ...FINANCIAL_TTM_ROWS.map((r) => r.key)].some((k) => /cashflow-from-ops|ending-cash/.test(k))).toBe(false);
  });
  it('quarterly Cashflow from Ops is the sum of its three months', () => {
    const v: Record<string, number> = { '2027-04': 100, '2027-05': -40, '2027-06': 15, '2027-07': 999 };
    expect(quarterMonths('2027-Q2')).toEqual(['2027-04', '2027-05', '2027-06']);
    expect(deriveQuarterValue('sum-months', (m) => v[m], '2027-Q2')).toBe(75);
    expect(deriveQuarterValue('sum-months', () => null, '2027-Q2')).toBeNull();
  });
  it('quarterly Ending Cash Balance takes the last month, not a sum', () => {
    const v: Record<string, number> = { '2027-10': 10, '2027-11': 20, '2027-12': 30 };
    expect(deriveQuarterValue('last-month', (m) => v[m], '2027-Q4')).toBe(30);
    expect(deriveQuarterValue('last-month', (m) => (m === '2027-12' ? null : 5), '2027-Q4')).toBeNull();
  });
  it('Ending Cash Balance is entered by hand until the Liquidity chart is connected', () => {
    const row = financialRowsFor('debt', 'base').find((r) => r.key === 'ending-cash-balance')!;
    expect(row.linked?.sourceMetricKey).toBeNull();
    expect(liveLink(row)).toBeUndefined();
    expect(liveLink({ linked: { ...row.linked!, status: 'live', sourceMetricKey: 'liquidity' } })).toBeDefined();
  });
  it('Adjusted Free Cash Balance is Consolidated only, quarter = last month, no YTD or TTM', () => {
    const row = financialRowsFor('consolidated', 'base').at(-1)!;
    expect(row).toMatchObject({ key: 'adjusted-free-cash-balance', label: 'Adjusted Free Cash Balance', format: 'currency', quarterly: 'last-month' });
    expect([...FINANCIAL_TTM_SUM_ROWS, ...FINANCIAL_YTD_SUM_ROWS].some((r) => r.source === row.key)).toBe(false);
    for (const s of ['finserv', 'debt', 'tech', 'firm']) expect(financialRowsFor(s).some((r) => r.key === row.key)).toBe(false);
  });
});

import { computeYtdSum, yearToDateMonths, FINANCIAL_CALC_ROWS, FINANCIAL_YTD_SUM_ROWS } from './financialsPlan';
describe('calculated YTD sums', () => {
  const v: Record<string, number> = { '2026-12': 1000, '2027-01': 10, '2027-02': 20, '2027-03': 30, '2027-06': 5, '2028-01': 7 };
  it('covers January through the month, or through the quarter\'s last month', () => {
    expect(yearToDateMonths('2027-03')).toEqual(['2027-01', '2027-02', '2027-03']);
    expect(yearToDateMonths('2027-Q2')).toEqual(['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06']);
    expect(yearToDateMonths('2028-01')).toEqual(['2028-01']);
  });
  it('sums only the entered months and resets every January', () => {
    expect(computeYtdSum((m) => v[m], '2027-03')).toBe(60);
    expect(computeYtdSum((m) => v[m], '2027-Q2')).toBe(65);
    expect(computeYtdSum((m) => v[m], '2027-12')).toBe(65);
    expect(computeYtdSum((m) => v[m], '2028-01')).toBe(7);
  });
  it('is blank when no month in the window has a value', () => {
    expect(computeYtdSum(() => null, '2027-12')).toBeNull();
    expect(computeYtdSum((m) => v[m], '2026-11')).toBeNull();
  });
  it('lists six YTD rows, each before its TTM pair and Cashflow from Ops last', () => {
    expect(FINANCIAL_YTD_SUM_ROWS.map((r) => r.key)).toEqual(['ytd-sum-revenue', 'ytd-sum-gross-margin', 'ytd-sum-total-opex', 'ytd-sum-total-expenses', 'ytd-sum-net-operating-income', 'ytd-sum-cashflow-from-ops']);
    expect(FINANCIAL_CALC_ROWS.map((r) => r.key)).toEqual(['ytd-sum-revenue', 'ttm-sum-revenue', 'ytd-sum-gross-margin', 'ttm-sum-gross-margin', 'ytd-sum-total-opex', 'ttm-sum-total-opex', 'ytd-sum-total-expenses', 'ttm-sum-total-expenses', 'ytd-sum-net-operating-income', 'ttm-sum-net-operating-income', 'ytd-sum-cashflow-from-ops']);
  });
});


import { financialSections, financialCalcRowsFor, FINANCIAL_FIRM_SECTION } from './financialsPlan';
import { isScenarioMetricKey, isSharedAcrossScenarios, scenarioForMetricKey } from '@/lib/planScenario';
describe('OPEX & Partner Comp section', () => {
  it('sits below Tech on Financials only, with four rows in order and no calculated rows', () => {
    expect(financialSections('base').map((s) => s.label)).toEqual([...FINANCIAL_SEGMENTS.map((s) => s.label), 'OPEX & Partner Comp']);
    expect(financialSections('ttm').some((s) => s.key === 'firm')).toBe(false);
    expect(FINANCIAL_FIRM_SECTION.note).toBe('Same in all scenarios.');
    expect(financialRowsFor('firm', 'base').map((r) => [r.key, r.label, r.format, r.quarterly])).toEqual([
      ['opex-core', 'OPEX: Core', 'currency', 'sum-months'], ['opex-discretionary', 'OPEX: Discretionary', 'currency', 'sum-months'],
      ['debt-service', 'Debt Service', 'currency', 'sum-months'], ['partner-comp', 'Partner Comp', 'currency', 'sum-months']]);
    expect(financialRowsFor('firm', 'ttm')).toEqual([]);
    expect(financialCalcRowsFor('firm')).toEqual([]);
    expect(financialCalcRowsFor('tech').length).toBeGreaterThan(0);
  });
  it('is stored once, as the Conservative row, for every scenario, and never under a unit', () => {
    for (const row of ['opex-core', 'opex-discretionary', 'debt-service', 'partner-comp']) {
      const k = financialMetricKey('firm', row);
      expect(isSharedAcrossScenarios(k)).toBe(true);
      expect(isScenarioMetricKey(k)).toBe(false);
      expect(['operating', 'reach'].map((s) => scenarioForMetricKey(k, s as 'reach'))).toEqual(['operating', 'operating']);
    }
    expect(isSharedAcrossScenarios(financialMetricKey('consolidated', 'total-opex'))).toBe(false);
    expect(scenarioForMetricKey(financialMetricKey('consolidated', 'total-opex'), 'reach')).toBe('reach');
    for (const s of FINANCIAL_SEGMENTS) expect(financialRowsFor(s.key).some((r) => /opex-core|opex-discretionary|debt-service|partner-comp/.test(r.key))).toBe(false);
  });
});
