import { formatUSDFromDollars } from '@/lib/formatters/currency';

/**
 * Structured term-sheet fields stored on a deal's funding source row
 * (deal_lenders). Shared by the deal page and the MCP tools so both read
 * and write the same columns with the same meaning.
 *
 * quote_amount = facility amount, quote_term = maturity. quote_rate is the
 * fixed rate when rate_type is 'fixed'; for 'floating' the rate is
 * rate_index + rate_spread and quote_rate may hold the current all-in rate.
 */
export const FACILITY_TYPES = [
  'Term loan',
  'Delayed-draw term loan',
  'Revolver',
  'ABL',
  'AR facility',
  'Factoring',
  'CAPEX/equipment',
  'MRR line',
  'Revenue-based',
  'Other',
] as const;

export const RATE_TYPES = ['fixed', 'floating'] as const;
export type RateType = (typeof RATE_TYPES)[number];

/** New term columns (everything except the three legacy quote_* columns). */
export const NEW_TERM_COLUMNS = [
  'facility_type',
  'tranches',
  'rate_type',
  'rate_index',
  'rate_spread',
  'interest_only_months',
  'advance_rate',
  'origination_fee',
  'unused_line_fee',
  'exit_fee',
  'prepayment_terms',
  'personal_guarantee',
  'covenants',
  'warrants',
  'warrant_coverage',
] as const;

/** Every editable term column, including the legacy quote_* ones. */
export const TERM_COLUMNS = ['quote_amount', 'quote_rate', 'quote_term', ...NEW_TERM_COLUMNS] as const;
export type TermColumn = (typeof TERM_COLUMNS)[number];

export interface LenderTerms {
  quote_amount: number | null;
  quote_rate: number | null;
  quote_term: string | null;
  facility_type: string | null;
  tranches: string | null;
  rate_type: string | null;
  rate_index: string | null;
  rate_spread: number | null;
  interest_only_months: number | null;
  advance_rate: number | null;
  origination_fee: number | null;
  unused_line_fee: number | null;
  exit_fee: number | null;
  prepayment_terms: string | null;
  personal_guarantee: boolean | null;
  covenants: string | null;
  warrants: boolean | null;
  warrant_coverage: string | null;
  terms_updated_at?: string | null;
}

const isFilled = (v: unknown) => v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '');

export function hasAnyTerm(terms: Partial<LenderTerms> | null | undefined): boolean {
  if (!terms) return false;
  return TERM_COLUMNS.some((k) => isFilled(terms[k]));
}

/** "11" for 11, "6.5" for 6.50 — no trailing zeros. */
export function formatPercentNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '';
  return String(Number(Number(value).toFixed(4)));
}

/** Parses a typed percent / number; '' clears. Returns undefined when the text is not a number. */
export function parseNumberInput(text: string): number | null | undefined {
  const cleaned = text.replace(/[%,\s]/g, '');
  if (cleaned === '') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

/** Parses a typed dollar amount: "2,000,000", "$2MM", "2.5m", "750k". '' clears; undefined = not a number. */
export function parseAmountInput(text: string): number | null | undefined {
  const cleaned = text.replace(/[$,\s]/g, '').toLowerCase();
  if (cleaned === '') return null;
  const match = cleaned.match(/^(\d*\.?\d+)(mm|m|k|b)?$/);
  if (!match) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return undefined;
  const mult = match[2] === 'b' ? 1e9 : match[2] === 'mm' || match[2] === 'm' ? 1e6 : match[2] === 'k' ? 1e3 : 1;
  return Math.round(base * mult * 100) / 100;
}

/**
 * Compact one-line summary for a funding source row, e.g.
 * "ABL · $2.00MM · 11% fixed · 85% adv · no PG". Returns '' when nothing is filled.
 */
export function formatTermSummary(terms: Partial<LenderTerms> | null | undefined): string {
  if (!terms) return '';
  const parts: string[] = [];
  if (isFilled(terms.facility_type)) parts.push(String(terms.facility_type).trim());
  if (terms.quote_amount != null) parts.push(formatUSDFromDollars(Number(terms.quote_amount)));

  const rate = formatPercentNumber(terms.quote_rate);
  const spread = formatPercentNumber(terms.rate_spread);
  const index = isFilled(terms.rate_index) ? String(terms.rate_index).trim() : '';
  if (terms.rate_type === 'floating') {
    if (index && spread) parts.push(`${index} + ${spread}%`);
    else if (index) parts.push(`${index} floating`);
    else if (spread) parts.push(`+${spread}% floating`);
    else if (rate) parts.push(`${rate}% floating`);
    else parts.push('floating');
  } else if (rate) {
    parts.push(terms.rate_type === 'fixed' ? `${rate}% fixed` : `${rate}%`);
  } else if (terms.rate_type === 'fixed') {
    parts.push('fixed');
  }

  if (isFilled(terms.quote_term)) parts.push(String(terms.quote_term).trim());
  const adv = formatPercentNumber(terms.advance_rate);
  if (adv) parts.push(`${adv}% adv`);
  if (terms.personal_guarantee === true) parts.push('PG');
  if (terms.personal_guarantee === false) parts.push('no PG');
  if (terms.warrants === true) parts.push('warrants');
  return parts.join(' · ');
}
