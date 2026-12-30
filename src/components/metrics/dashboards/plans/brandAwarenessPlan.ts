/**
 * Master Plan "Brand Awareness" tab: one plan (no Operating/Reach), each row entered at its own cadence.
 * Stored in insights_metric_targets as metric_key = plan:brand-awareness:{row} (scenario 'operating'),
 * period_month = YYYY-MM, YYYY-Qn, YYYY-Hn or YYYY. Each row's cadence is a saved setting
 * (master_plan_row_settings); format and rollup are fixed here.
 */

export const BRAND_TAB = 'brand-awareness';
export const BRAND_TAB_LABEL = 'Brand Awareness';

export const CADENCES = ['monthly', 'quarterly', 'semiannual', 'annual'] as const;
export type Cadence = (typeof CADENCES)[number];
export const CADENCE_LABELS: Record<Cadence, string> = { monthly: 'Monthly', quarterly: 'Quarterly', semiannual: 'Semiannual', annual: 'Annual' };
const CADENCE_MONTHS: Record<Cadence, number> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

export type BrandFormat = 'number' | 'percent' | 'decimal2';
/** How a longer period is calculated from the row's own periods. Rates, scores and follower counts are never summed. */
export type BrandRollup = 'sum' | 'last-value' | 'none';
export interface BrandRowDef { key: string; label: string; format: BrandFormat; defaultCadence: Cadence; rollup: BrandRollup }

export const BRAND_ROWS: BrandRowDef[] = [
  { key: 'contacts-added-to-sequences', label: 'Contacts added to sequences', format: 'number', defaultCadence: 'monthly', rollup: 'sum' },
  { key: 'blog-posts-published', label: 'Blog posts published', format: 'number', defaultCadence: 'monthly', rollup: 'sum' },
  { key: 'seo-clicks', label: 'SEO clicks', format: 'number', defaultCadence: 'monthly', rollup: 'sum' },
  { key: 'ai-search-readiness-score', label: 'AI search readiness score', format: 'number', defaultCadence: 'monthly', rollup: 'last-value' },
  { key: 'referrals-added', label: 'Referrals added', format: 'number', defaultCadence: 'monthly', rollup: 'sum' },
  { key: 'email-open-rate', label: 'Email open rate', format: 'percent', defaultCadence: 'quarterly', rollup: 'none' },
  { key: 'email-clickthrough-rate', label: 'Email clickthrough rate', format: 'percent', defaultCadence: 'quarterly', rollup: 'none' },
  { key: 'email-campaign-deals-on-board', label: 'Email Campaign deals on the board', format: 'number', defaultCadence: 'quarterly', rollup: 'sum' },
  { key: 'inbound-deals-on-board', label: 'Inbound deals on the board', format: 'number', defaultCadence: 'quarterly', rollup: 'sum' },
  { key: 'linkedin-followers', label: 'LinkedIn followers', format: 'number', defaultCadence: 'quarterly', rollup: 'last-value' },
  { key: 'market-awareness-score', label: 'Market Awareness Score', format: 'decimal2', defaultCadence: 'quarterly', rollup: 'last-value' },
  { key: 'industry-research-reports', label: 'Industry & research reports', format: 'number', defaultCadence: 'quarterly', rollup: 'sum' },
  { key: 'brand-perception', label: 'Brand perception', format: 'number', defaultCadence: 'semiannual', rollup: 'last-value' },
  { key: 'deal-announcements', label: 'Deal announcements', format: 'number', defaultCadence: 'annual', rollup: 'sum' },
];

const KEY_PREFIX = `plan:${BRAND_TAB}:`;
export const brandMetricKey = (rowKey: string) => `${KEY_PREFIX}${rowKey}`;
export const isBrandMetricKey = (metricKey: string) => metricKey.startsWith(KEY_PREFIX);
export const brandRowFor = (metricKey: string) => BRAND_ROWS.find((r) => brandMetricKey(r.key) === metricKey);

/** The cadence a period key belongs to: 2027-03, 2027-Q1, 2027-H1 or 2027. */
export function periodCadence(period: string): Cadence | null {
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return 'monthly';
  if (/^\d{4}-Q[1-4]$/.test(period)) return 'quarterly';
  if (/^\d{4}-H[12]$/.test(period)) return 'semiannual';
  if (/^\d{4}$/.test(period)) return 'annual';
  return null;
}

/** First and last month (YYYY-MM) a period covers; null when the text is not a period. */
export function periodBounds(period: string): [string, string] | null {
  const cadence = periodCadence(period);
  if (!cadence) return null;
  const year = period.slice(0, 4);
  const length = CADENCE_MONTHS[cadence];
  const index = cadence === 'monthly' ? Number(period.slice(5, 7)) : cadence === 'annual' ? 1 : Number(period.slice(-1));
  const month = (m: number) => `${year}-${String(m).padStart(2, '0')}`;
  return [month((index - 1) * length + 1), month(index * length)];
}

export interface BrandPeriod { key: string; label: string; period_type: Cadence }

/** One year's columns in calendar order: each quarter after its months, each half after its quarters, the year last. */
export function brandPeriods(year: number): BrandPeriod[] {
  const out: BrandPeriod[] = [];
  const yy = String(year % 100).padStart(2, '0');
  for (let month = 1; month <= 12; month++) {
    const name = new Date(year, month - 1, 1).toLocaleDateString('en-US', { month: 'short' });
    out.push({ key: `${year}-${String(month).padStart(2, '0')}`, label: `${name}-${yy}`, period_type: 'monthly' });
    if (month % 3 === 0) out.push({ key: `${year}-Q${month / 3}`, label: `Q${month / 3} ${year}`, period_type: 'quarterly' });
    if (month % 6 === 0) out.push({ key: `${year}-H${month / 6}`, label: `H${month / 6} ${year}`, period_type: 'semiannual' });
  }
  out.push({ key: String(year), label: `FY ${year}`, period_type: 'annual' });
  return out;
}

/** The row's own periods inside a longer period, in order (e.g. the months of a quarter). */
export function partsOfPeriod(period: string, cadence: Cadence): string[] {
  const bounds = periodBounds(period);
  if (!bounds) return [];
  const [start, end] = bounds;
  return brandPeriods(Number(period.slice(0, 4)))
    .filter((p) => p.period_type === cadence)
    .filter((p) => { const [a, b] = periodBounds(p.key)!; return a >= start && b <= end; })
    .map((p) => p.key);
}

export type BrandCell =
  | { kind: 'entry'; value: number | null }
  | { kind: 'rollup'; value: number | null }
  | { kind: 'none'; value: null };

/**
 * What one row shows in one period. Only periods matching the cadence are entered; shorter periods show nothing;
 * longer ones show the rollup of the row's own periods, or nothing when the row has no rollup. Blank is never 0.
 */
export function brandCell(row: BrandRowDef, cadence: Cadence, period: string, get: (period: string) => number | null | undefined): BrandCell {
  const own = periodCadence(period);
  if (!own) return { kind: 'none', value: null };
  const read = (p: string) => { const v = get(p); return v != null && Number.isFinite(v) ? v : null; };
  if (own === cadence) return { kind: 'entry', value: read(period) };
  if (CADENCE_MONTHS[own] < CADENCE_MONTHS[cadence] || row.rollup === 'none') return { kind: 'none', value: null };
  const parts = partsOfPeriod(period, cadence);
  if (row.rollup === 'last-value') return { kind: 'rollup', value: read(parts[parts.length - 1]) };
  const entered = parts.map(read).filter((v): v is number => v !== null);
  return { kind: 'rollup', value: entered.length ? Math.round(entered.reduce((a, b) => a + b, 0) * 1e6) / 1e6 : null };
}

export function brandRollupText(row: BrandRowDef): string {
  if (row.rollup === 'sum') return 'sum of the entered periods inside the longer period';
  if (row.rollup === 'last-value') return 'the last period inside the longer period, never summed or averaged';
  return 'no rollup: longer periods are blank';
}

/** Why a value cannot be saved for this row, or null when it can. */
export function brandValueError(row: BrandRowDef, value: number): string | null {
  if (!Number.isFinite(value)) return 'Enter a number';
  if (value < 0) return 'Must be zero or positive';
  if (row.format === 'percent' && value > 100) return 'Percent must be 100 or less';
  if (row.format === 'decimal2' && Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) return 'Use at most 2 decimals';
  return null;
}

/** Typed text to a number: blank is null; commas, spaces and a % sign are accepted. NaN when it is not a number. */
export function parseBrandInput(raw: string): number | null {
  const s = raw.replace(/[,%\s]/g, '');
  return s === '' ? null : Number(s);
}

export function formatBrandValue(value: number, format: BrandFormat): string {
  if (format === 'decimal2') return value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const text = value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return format === 'percent' ? `${text}%` : text;
}
