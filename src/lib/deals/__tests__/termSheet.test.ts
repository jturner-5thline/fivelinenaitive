import { describe, expect, it } from 'vitest';
import { formatTermSummary, hasAnyTerm, parseAmountInput, parseNumberInput } from '../termSheet';

describe('term sheet summary', () => {
  it('summarises a fixed-rate ABL facility', () => {
    expect(
      formatTermSummary({ facility_type: 'ABL', quote_amount: 2_000_000, quote_rate: 11, rate_type: 'fixed', advance_rate: 85, personal_guarantee: false }),
    ).toBe('ABL · $2.00MM · 11% fixed · 85% adv · no PG');
  });
  it('uses index + spread for floating rates instead of the all-in rate', () => {
    expect(formatTermSummary({ rate_type: 'floating', rate_index: 'SOFR', rate_spread: 6.5, quote_rate: 10.8, personal_guarantee: true })).toBe('SOFR + 6.5% · PG');
  });
  it('is empty when nothing is filled', () => {
    expect(formatTermSummary({ facility_type: '  ', quote_amount: null })).toBe('');
    expect(formatTermSummary(null)).toBe('');
  });
});

describe('term sheet helpers', () => {
  it('detects any filled term, including false booleans and legacy quote fields', () => {
    expect(hasAnyTerm({ quote_amount: null, tranches: '' })).toBe(false);
    expect(hasAnyTerm({ personal_guarantee: false })).toBe(true);
    expect(hasAnyTerm({ quote_term: '36 months' })).toBe(true);
  });
  it('parses amounts with separators and suffixes', () => {
    expect(parseAmountInput('$2,000,000')).toBe(2_000_000);
    expect(parseAmountInput('2.5MM')).toBe(2_500_000);
    expect(parseAmountInput('750k')).toBe(750_000);
    expect(parseAmountInput('')).toBeNull();
    expect(parseAmountInput('two million')).toBeUndefined();
  });
  it('parses percents, clears on empty and rejects text', () => {
    expect(parseNumberInput('11%')).toBe(11);
    expect(parseNumberInput(' ')).toBeNull();
    expect(parseNumberInput('abc')).toBeUndefined();
  });
});
