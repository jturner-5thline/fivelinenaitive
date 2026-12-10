import { describe, it, expect } from 'vitest';
import {
  DEBT_RATING_BY_ACCOUNT, LIAB_REALM_ADVISORS, LIAB_REALM_CAPITAL, LIAB_REALM_FINSERV, LIAB_ROWS,
  extractRowValue, liabRowRealmIds, liabRowSourceLabel,
} from './liabilityRows';

const data = (name: string, value: string) => ({ type: 'Data', ColData: [{ value: name }, { value }] });
const section = (group: string | undefined, total: string, rows: unknown[]) => ({
  type: 'Section', group, Summary: { ColData: [{ value: 'Total' }, { value: total }] }, Rows: { Row: rows },
});
// Balances as stored on 2026-12-10.
const parent = {
  Rows: { Row: [section('Liabilities', '845271.44', [
    section('CreditCards', '112855.87', [data('AMEX 41002', '52936.83')]),
    section('OtherCurrentLiabilities', '313795.26', [
      data('Amex Credit Line', '27701.65'), data('M&T Line of Credit (96001)', '83377.00'), data('WAA Loan', '169848.94'),
    ]),
    section('LongTermLiabilities', '418620.31', [
      section(undefined, '106047.65', [data('Dimension Funding', '27546.91'), data('SBA Loan 1 (SBA)', '33871.43')]),
      data('SBA Loan 2 (IC)', '281501.23'),
      section(undefined, '78500.74', [data('Due to John Moffitt', '35992.04'), data('Due to James Turner', '42508.70')]),
      data('Due to James - Draw Equalization', '-12479.57'),
    ]),
  ])] },
};
const advisors = { Rows: { Row: [data('Headway Capital Loan', '49330.29')] } };
const finserv = { Rows: { Row: [data('WAA Promissory Note (November 2025)', '15000.00')] } };
const all: Record<string, unknown> = { [LIAB_REALM_CAPITAL]: parent, [LIAB_REALM_ADVISORS]: advisors, [LIAB_REALM_FINSERV]: finserv };
const reportFor = (id: string) => all[id] ?? null;
const row = (name: string) => LIAB_ROWS.find((r) => r.name === name)!;
const value = (name: string, lookup = reportFor) => extractRowValue(row(name), lookup);

describe('liability rows', () => {
  it('SBA Loan sums both SBA loans', () => {
    expect(value('SBA Loan')).toBe(315372.66);
  });

  it('Other Loans sums WAA Loan, Dimension Funding and the WAA note held in Financial Services', () => {
    expect(value('Other Loans')).toBe(212395.85);
    expect(liabRowRealmIds(row('Other Loans'))).toEqual([LIAB_REALM_CAPITAL, LIAB_REALM_FINSERV]);
    expect(liabRowSourceLabel(row('Other Loans'))).toBe('WAA Loan + Dimension Funding + WAA Promissory Note (November 2025)');
  });

  it('Partner loans sums the two partner notes by exact name only', () => {
    expect(value('Partner loans')).toBe(78500.74); // "Draw Equalization" is not included
  });

  it('leaves the single-account and credit card rows as they were', () => {
    expect(value('Headway LOC')).toBe(49330.29);
    expect(value('AMEX LOC')).toBe(27701.65);
    expect(value('M&T LOC')).toBe(83377);
    expect(value("CC's (Est.)")).toBe(112855.87);
  });

  it('the total covers every account', () => {
    const total = LIAB_ROWS.reduce((sum, r) => sum + (extractRowValue(r, reportFor) ?? 0), 0);
    expect(Math.round(total * 100) / 100).toBe(879534.06);
  });

  it('rates the rows A/B/B/B/A/C/C as agreed', () => {
    expect(DEBT_RATING_BY_ACCOUNT).toEqual({
      'SBA Loan': 'A', 'M&T LOC': 'A', 'AMEX LOC': 'B', 'Other Loans': 'B', 'Partner loans': 'B',
      'Headway LOC': 'C', "CC's (Est.)": 'C',
    });
    expect(LIAB_ROWS.every((r) => DEBT_RATING_BY_ACCOUNT[r.name])).toBe(true);
  });

  it('counts an account missing from a loaded report as zero', () => {
    const before = { ...all, [LIAB_REALM_FINSERV]: { Rows: { Row: [data('Something else', '1.00')] } } };
    expect(value('Other Loans', (id) => before[id] ?? null)).toBe(197395.85);
  });

  it('is unavailable, not understated, when a needed realm has no report', () => {
    const missing = { ...all, [LIAB_REALM_FINSERV]: null };
    expect(value('Other Loans', (id) => missing[id] ?? null)).toBeNull();
    expect(value('SBA Loan', (id) => missing[id] ?? null)).toBe(315372.66);
  });

  it('is unavailable when none of the accounts appear', () => {
    expect(value('SBA Loan', () => advisors)).toBeNull();
  });
});
