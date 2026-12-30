import { describe, expect, it } from 'vitest';
import { BRAND_ROWS, brandCell, brandMetricKey, brandPeriods, brandValueError, formatBrandValue, periodBounds, type Cadence } from './brandAwarenessPlan';

const row = (key: string) => BRAND_ROWS.find((r) => r.key === key)!;
const at = (key: string, period: string, values: Record<string, number>, cadence: Cadence = row(key).defaultCadence) => brandCell(row(key), cadence, period, (p) => values[p]);

describe('Brand Awareness rows', () => {
  it('lists the 14 requested rows with their format, cadence and rollup', () => {
    expect(BRAND_ROWS.map((r) => [r.label, r.format, r.defaultCadence, r.rollup])).toEqual([
      ['Contacts added to sequences', 'number', 'monthly', 'sum'],
      ['Blog posts published', 'number', 'monthly', 'sum'],
      ['SEO clicks', 'number', 'monthly', 'sum'],
      ['AI search readiness score', 'number', 'monthly', 'last-value'],
      ['Referrals added', 'number', 'monthly', 'sum'],
      ['Email open rate', 'percent', 'quarterly', 'none'],
      ['Email clickthrough rate', 'percent', 'quarterly', 'none'],
      ['Email Campaign deals on the board', 'number', 'quarterly', 'sum'],
      ['Inbound deals on the board', 'number', 'quarterly', 'sum'],
      ['LinkedIn followers', 'number', 'quarterly', 'last-value'],
      ['Market Awareness Score', 'decimal2', 'quarterly', 'last-value'],
      ['Industry & research reports', 'number', 'quarterly', 'sum'],
      ['Brand perception', 'number', 'semiannual', 'last-value'],
      ['Deal announcements', 'number', 'annual', 'sum'],
    ]);
    expect(brandMetricKey('seo-clicks')).toBe('plan:brand-awareness:seo-clicks');
  });
  it('never sums a score, rate or follower count', () => {
    for (const key of ['ai-search-readiness-score', 'email-open-rate', 'email-clickthrough-rate', 'linkedin-followers', 'market-awareness-score', 'brand-perception']) expect(row(key).rollup).not.toBe('sum');
  });
  it('lays one year out with each quarter, half and the year after their months', () => {
    expect(brandPeriods(2027).map((p) => p.key)).toEqual(['2027-01', '2027-02', '2027-03', '2027-Q1', '2027-04', '2027-05', '2027-06', '2027-Q2', '2027-H1', '2027-07', '2027-08', '2027-09', '2027-Q3', '2027-10', '2027-11', '2027-12', '2027-Q4', '2027-H2', '2027']);
    expect(periodBounds('2027-H2')).toEqual(['2027-07', '2027-12']);
    expect(periodBounds('2027-Q2')).toEqual(['2027-04', '2027-06']);
  });
});

describe('which periods are entered', () => {
  it('only the periods matching the cadence', () => {
    for (const cadence of ['monthly', 'quarterly', 'semiannual', 'annual'] as const) {
      const entered = brandPeriods(2027).filter((p) => at('seo-clicks', p.key, {}, cadence).kind === 'entry');
      expect(entered.every((p) => p.period_type === cadence)).toBe(true);
      expect(entered).toHaveLength({ monthly: 12, quarterly: 4, semiannual: 2, annual: 1 }[cadence]);
    }
  });
  it('shows nothing, not 0, in shorter periods, and ignores values left there', () => {
    expect(at('brand-perception', '2027-03', { '2027-03': 9 })).toEqual({ kind: 'none', value: null });
    expect(at('brand-perception', '2027-Q1', {})).toEqual({ kind: 'none', value: null });
    expect(at('deal-announcements', '2027-H1', {})).toEqual({ kind: 'none', value: null });
  });
});

describe('rollups', () => {
  it('sum adds what was entered and is blank, not 0, when nothing was', () => {
    const months = { '2027-01': 10, '2027-03': 5, '2027-04': 7 };
    expect(at('seo-clicks', '2027-Q1', months).value).toBe(15);
    expect(at('seo-clicks', '2027-H1', months).value).toBe(22);
    expect(at('seo-clicks', '2027', months).value).toBe(22);
    expect(at('seo-clicks', '2027-Q3', months)).toEqual({ kind: 'rollup', value: null });
    expect(at('seo-clicks', '2027-Q1', { '2027-01': 0 }).value).toBe(0);
    // Adds the row's own quarters, never stray monthly values.
    expect(at('industry-research-reports', '2027', { '2027-Q1': 1, '2027-Q3': 2, '2027-01': 50 }).value).toBe(3);
  });
  it('last value takes the final period inside the longer one, never a sum or average', () => {
    const scores = { '2027-01': 60, '2027-02': 70, '2027-03': 80, '2027-12': 90 };
    expect(at('ai-search-readiness-score', '2027-Q1', scores).value).toBe(80);
    expect(at('ai-search-readiness-score', '2027', scores).value).toBe(90);
    expect(at('linkedin-followers', '2027-H1', { '2027-Q1': 1000, '2027-Q2': 1200 }).value).toBe(1200);
    expect(at('linkedin-followers', '2027-H1', { '2027-Q1': 1000 }).value).toBeNull();
    expect(at('brand-perception', '2027', { '2027-H1': 4, '2027-H2': 5 }).value).toBe(5);
  });
  it('rates have no rollup', () => {
    const rates = { '2027-Q1': 20, '2027-Q2': 30 };
    for (const period of ['2027-H1', '2027']) expect(at('email-open-rate', period, rates)).toEqual({ kind: 'none', value: null });
  });
  it('follows a changed cadence without converting saved values', () => {
    const values = { '2027-Q1': 100, '2027-01': 3, '2027-02': 4 };
    expect(at('linkedin-followers', '2027-02', values, 'monthly')).toEqual({ kind: 'entry', value: 4 });
    expect(at('linkedin-followers', '2027-Q1', values, 'monthly')).toEqual({ kind: 'rollup', value: null });
    expect(at('linkedin-followers', '2027-Q1', values, 'quarterly')).toEqual({ kind: 'entry', value: 100 });
  });
});

describe('values', () => {
  it('rejects negatives, percentages over 100 and a third score decimal', () => {
    expect(brandValueError(row('seo-clicks'), -1)).toMatch(/zero or positive/);
    expect(brandValueError(row('email-open-rate'), 101)).toMatch(/100 or less/);
    expect(brandValueError(row('market-awareness-score'), 1.234)).toMatch(/2 decimals/);
    expect(brandValueError(row('market-awareness-score'), 1.23)).toBeNull();
  });
  it('formats percent and two-decimal scores', () => {
    expect(formatBrandValue(22.5, 'percent')).toBe('22.5%');
    expect(formatBrandValue(7, 'decimal2')).toBe('7.00');
    expect(formatBrandValue(12500, 'number')).toBe('12,500');
  });
});
