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
    expect(financialRowsFor('consolidated')[9].label).toBe('TTM Avg Headcount');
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

import { FINANCIAL_SEGMENTS, deriveQuarterValue, quarterMonths, linkedSourceLabel, FINANCIAL_TTM_SUM_ROWS, FINANCIAL_TTM_ROWS } from './financialsPlan';
describe('Cashflow from Ops and Ending Cash Balance rows', () => {
  it('sit directly after Margin % in every section, in order', () => {
    for (const s of FINANCIAL_SEGMENTS) {
      const keys = financialRowsFor(s.key, 'base').map((r) => r.key);
      expect(keys.slice(keys.indexOf('margin-pct'))).toEqual(['margin-pct', 'cashflow-from-ops', 'ending-cash-balance']);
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
  it('Ending Cash Balance is linked with no source yet', () => {
    const row = financialRowsFor('debt', 'base').find((r) => r.key === 'ending-cash-balance')!;
    expect(row.linked?.sourceMetricKey).toBeNull();
    expect(linkedSourceLabel(row.linked!)).toBe('Linked: Liquidity chart (coming soon)');
  });
});
