/**
 * Master Plan "Financials" tab: basic P&L plan figures by segment, entered
 * monthly and quarterly. Stored in insights_metric_targets as
 * metric_key = plan:financials:{segment}:{row}, period_month = YYYY-MM or YYYY-Qn.
 */
import { SHARED_FINANCIALS_SECTION, type PlanScenario } from '@/lib/planScenario';

export type FinancialFormat = 'currency' | 'percent' | 'number';

export const FINANCIAL_SEGMENTS = [
  { key: 'consolidated', label: 'Consolidated / Parent' },
  { key: 'finserv', label: 'FinServ' },
  { key: 'debt', label: 'Debt Services' },
  { key: 'tech', label: 'Tech' },
] as const;

/** How a row's quarterly cell is derived from its months instead of being entered. */
export type QuarterRule = 'sum-months' | 'last-month';
/** A read-only row fed by another naitive source. sourceMetricKey stays null until the source exists. */
export interface LinkedSource { label: string; status: 'coming_soon' | 'live'; sourceMetricKey: string | null }
export interface FinancialRowDef { key: string; label: string; format: FinancialFormat; quarterly?: QuarterRule; linked?: LinkedSource; onlyIn?: string }
export const LIQUIDITY_CHART_LINK: LinkedSource = { label: 'Liquidity chart', status: 'coming_soon', sourceMetricKey: null };
/**
 * Value of a linked row for one scenario, segment and month. Every scenario is blank until the
 * source is wired; when the liquidity chart exists, read its per-scenario series here.
 */
export interface LinkedSourceContext { scenario: PlanScenario; segment: string; period: string }
export function readLinkedSource(link: LinkedSource, _ctx: LinkedSourceContext): number | null {
  if (!link.sourceMetricKey || link.status !== 'live') return null;
  return null;
}
/** A linked row is locked only once its source is live; until then it is entered like any other row. */
export const liveLink = (row: { linked?: LinkedSource }) => (row.linked?.status === 'live' ? row.linked : undefined);
/** How a derived quarter is calculated, for tooltips and the connector. */
export const quarterRuleText = (rule: QuarterRule) => (rule === 'last-month' ? 'the last month of the quarter, not a sum' : 'sum of the 3 months in the quarter');
export const linkedSourceLabel = (l: LinkedSource) => `Linked: ${l.label}${l.status === 'coming_soon' ? ' (coming soon)' : ''}`;

export const FINANCIAL_ROWS: FinancialRowDef[] = [
  { key: 'revenue', label: 'Revenue', format: 'currency' },
  { key: 'gross-margin', label: 'Gross Margin', format: 'currency' },
  { key: 'gross-margin-pct', label: 'Gross Margin %', format: 'percent' },
  { key: 'total-opex', label: 'Total Operating Expenses', format: 'currency' },
  { key: 'total-firm-expenses', label: 'Total Firm Expenses (COGS+OP)', format: 'currency' },
  { key: 'net-operating-income', label: 'Net Operating Income', format: 'currency' },
  { key: 'margin-pct', label: 'Margin %', format: 'percent' },
  // Manual in every section (Consolidated is not a roll-up); quarters are the sum of their months.
  { key: 'cashflow-from-ops', label: 'Cashflow from Ops', format: 'currency', quarterly: 'sum-months' },
  // Entered monthly until the liquidity chart is connected; a quarter shows its last month.
  { key: 'ending-cash-balance', label: 'Ending Cash Balance', format: 'currency', quarterly: 'last-month', linked: LIQUIDITY_CHART_LINK },
  { key: 'adjusted-free-cash-balance', label: 'Adjusted Free Cash Balance', format: 'currency', quarterly: 'last-month', onlyIn: 'consolidated' },
];

/**
 * Firm-level section shown below the unit sections on the Financials tab only. Its rows exist once
 * (never per unit), are entered monthly, hold one value shared by every scenario (stored as the Operating row),
 * have no YTD or TTM rows and do not roll into any other row.
 */
export const FINANCIAL_FIRM_SECTION = { key: SHARED_FINANCIALS_SECTION, label: 'OPEX & Partner Comp', note: 'Same in all scenarios.' } as const;
export const FINANCIAL_FIRM_ROWS: FinancialRowDef[] = [
  { key: 'opex-core', label: 'OPEX: Core', format: 'currency', quarterly: 'sum-months' },
  { key: 'opex-discretionary', label: 'OPEX: Discretionary', format: 'currency', quarterly: 'sum-months' },
  { key: 'debt-service', label: 'Debt Service', format: 'currency', quarterly: 'sum-months' },
  { key: 'partner-comp', label: 'Partner Comp', format: 'currency', quarterly: 'sum-months' },
];
export type FinancialSection = { key: string; label: string; note?: string };

/** The three YYYY-MM keys of a YYYY-Qn period. */
export function quarterMonths(period: string): string[] {
  const y = period.slice(0, 4); const q = Number(period.slice(-1));
  return [1, 2, 3].map((i) => `${y}-${String((q - 1) * 3 + i).padStart(2, '0')}`);
}
/** Quarterly value from monthly values: the sum of the entered months, or the quarter's last month. Null when nothing to show. */
export function deriveQuarterValue(rule: QuarterRule, get: (month: string) => number | null | undefined, period: string): number | null {
  const months = quarterMonths(period);
  if (rule === 'last-month') { const v = get(months[2]); return v != null && Number.isFinite(v) ? v : null; }
  let total = 0; let any = false;
  for (const m of months) { const v = get(m); if (v != null && Number.isFinite(v)) { total += v; any = true; } }
  return any ? total : null;
}

/** TTM per-head efficiency rows, shown under every segment. */
export const FINANCIAL_TTM_ROWS: { key: string; label: string; format: FinancialFormat }[] = [
  { key: 'ttm-revenue-per-head', label: 'TTM Revenue/Head', format: 'currency' },
  { key: 'ttm-gross-profit-per-head', label: 'TTM Gross Profit/Head', format: 'currency' },
  { key: 'ttm-operating-profit-per-head', label: 'TTM Operating Profit/Head', format: 'currency' },
  { key: 'ttm-operating-cashflow-per-head', label: 'TTM Operating Cashflow/Head', format: 'currency' },
];

/** Calculated (read-only) TTM sum rows: each period sums the trailing 12 months (or 4 quarters) of a base row. */
export const FINANCIAL_TTM_SUM_ROWS: { key: string; label: string; format: FinancialFormat; source: string }[] = [
  { key: 'ttm-sum-revenue', label: 'TTM Revenue', format: 'currency', source: 'revenue' },
  { key: 'ttm-sum-gross-margin', label: 'TTM Gross Margin', format: 'currency', source: 'gross-margin' },
  { key: 'ttm-sum-total-opex', label: 'TTM Operating Expenses', format: 'currency', source: 'total-opex' },
  { key: 'ttm-sum-total-expenses', label: 'TTM Total Expenses', format: 'currency', source: 'total-firm-expenses' },
  { key: 'ttm-sum-net-operating-income', label: 'TTM Net Operating Income', format: 'currency', source: 'net-operating-income' },
];
/** First period that shows a calculated TTM value. */
export const TTM_SUM_START_YEAR = 2027;

/** Trailing periods (inclusive) ending at `period` (YYYY-MM -> 12 months, YYYY-Qn -> 4 quarters). */
export function trailingPeriods(period: string): string[] {
  const y = Number(period.slice(0, 4));
  const q = /Q(\d)$/.exec(period);
  if (q) return Array.from({ length: 4 }, (_, i) => { const idx = y * 4 + Number(q[1]) - 1 - i; return `${Math.floor(idx / 4)}-Q${(idx % 4) + 1}`; }).reverse();
  const m = Number(period.slice(5, 7));
  return Array.from({ length: 12 }, (_, i) => { const idx = y * 12 + m - 1 - i; return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`; }).reverse();
}

/** TTM sum for one period from available trailing values; null before 2027 or when no trailing value exists. */
export function computeTtmSum(get: (period: string) => number | null | undefined, period: string): number | null {
  if (Number(period.slice(0, 4)) < TTM_SUM_START_YEAR) return null;
  let total = 0; let any = false;
  for (const p of trailingPeriods(period)) { const v = get(p); if (v != null && Number.isFinite(v)) { total += v; any = true; } }
  return any ? total : null;
}

/** Calculated (read-only) year-to-date rows: each period sums the source row's months from January through that period. */
export const FINANCIAL_YTD_SUM_ROWS: { key: string; label: string; format: FinancialFormat; source: string }[] = [
  { key: 'ytd-sum-revenue', label: 'YTD Revenue', format: 'currency', source: 'revenue' },
  { key: 'ytd-sum-gross-margin', label: 'YTD Gross Margin', format: 'currency', source: 'gross-margin' },
  { key: 'ytd-sum-total-opex', label: 'YTD Operating Expenses', format: 'currency', source: 'total-opex' },
  { key: 'ytd-sum-total-expenses', label: 'YTD Total Expenses', format: 'currency', source: 'total-firm-expenses' },
  { key: 'ytd-sum-net-operating-income', label: 'YTD Net Operating Income', format: 'currency', source: 'net-operating-income' },
  { key: 'ytd-sum-cashflow-from-ops', label: 'YTD Cashflow from Ops', format: 'currency', source: 'cashflow-from-ops' },
];
export const YTD_ROW_PREFIX = 'ytd-sum-';
export const YTD_CALC_TITLE = 'Calculated: sum of year-to-date months';
export const YTD_CALC_DESCRIPTION = 'Year to date: sum of the source row\'s entered months from January of that year through the month (monthly) or through the quarter\'s last month (quarterly); resets each January; blank when no month in the window has a value';

/** Month keys from January through `period` (YYYY-MM), or through the last month of a YYYY-Qn quarter. */
export function yearToDateMonths(period: string): string[] {
  const y = period.slice(0, 4);
  const q = /Q(\d)$/.exec(period);
  const last = q ? Number(q[1]) * 3 : Number(period.slice(5, 7));
  return Array.from({ length: last }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
}
/** YTD sum of the entered months; null when no month in the window has a value. `get` reads monthly values. */
export function computeYtdSum(get: (month: string) => number | null | undefined, period: string): number | null {
  let total = 0; let any = false;
  for (const m of yearToDateMonths(period)) { const v = get(m); if (v != null && Number.isFinite(v)) { total += v; any = true; } }
  return any ? total : null;
}

export type FinancialCalcRow = { key: string; label: string; format: FinancialFormat; source: string; calc: 'ttm' | 'ytd' };
/** The calculated block under each Financials section: every YTD row directly before its TTM pair, unpaired YTD rows last. */
export const FINANCIAL_CALC_ROWS: FinancialCalcRow[] = [
  ...FINANCIAL_TTM_SUM_ROWS.flatMap((t) => [
    ...FINANCIAL_YTD_SUM_ROWS.filter((y) => y.source === t.source).map((y) => ({ ...y, calc: 'ytd' as const })),
    { ...t, calc: 'ttm' as const },
  ]),
  ...FINANCIAL_YTD_SUM_ROWS.filter((y) => !FINANCIAL_TTM_SUM_ROWS.some((t) => t.source === y.source)).map((y) => ({ ...y, calc: 'ytd' as const })),
];

export type FinancialRowPart = 'all' | 'base' | 'ttm';
/** Sections in display order: the unit sections, then the firm-level section on the Financials tab ('base') only. */
export function financialSections(part: FinancialRowPart = 'base'): FinancialSection[] {
  return part === 'ttm' ? [...FINANCIAL_SEGMENTS] : [...FINANCIAL_SEGMENTS, FINANCIAL_FIRM_SECTION];
}
export const financialSectionLabel = (key: string) => financialSections('base').find((s) => s.key === key)?.label;
/** Calculated YTD/TTM rows under a section; the firm-level section has none. */
export const financialCalcRowsFor = (segment: string): FinancialCalcRow[] => (segment === FINANCIAL_FIRM_SECTION.key ? [] : FINANCIAL_CALC_ROWS);
/** Rows for one segment. Consolidated adds TTM Avg Headcount; segment units label total expenses as unit expenses.
 *  'base' = P&L rows (Financials tab), 'ttm' = TTM rows (KPIs & Metrics tab); storage keys are the same either way. */
export function financialRowsFor(segment: string, part: FinancialRowPart = 'all'): FinancialRowDef[] {
  if (segment === FINANCIAL_FIRM_SECTION.key) return part === 'ttm' ? [] : FINANCIAL_FIRM_ROWS;
  const base = FINANCIAL_ROWS.filter((r) => !r.onlyIn || r.onlyIn === segment).map((r) =>
    r.key === 'total-firm-expenses' && segment !== 'consolidated' ? { ...r, label: 'Total Unit Expenses (COGS+OP)' } : r,
  );
  const ttm = segment === 'consolidated'
    ? [{ key: 'ttm-avg-headcount', label: 'TTM Avg Headcount', format: 'number' as FinancialFormat }, ...FINANCIAL_TTM_ROWS]
    : FINANCIAL_TTM_ROWS;
  return part === 'base' ? base : part === 'ttm' ? ttm : [...base, ...ttm];
}

/** Master Plan month header label, MMM-YY (e.g. Jan-27). */
export function monthHeaderLabel(year: number, monthIndex: number) {
  const m = new Date(year, monthIndex, 1).toLocaleDateString('en-US', { month: 'short' });
  return `${m}-${String(year % 100).padStart(2, '0')}`;
}

export const FINANCIAL_YEARS = [2026, 2027, 2028];

export function financialMetricKey(segment: string, row: string) {
  return `plan:financials:${segment}:${row}`;
}

export function financialPeriods(year: number, mode: 'monthly' | 'quarterly') {
  if (mode === 'quarterly') return [1, 2, 3, 4].map((q) => ({ key: `${year}-Q${q}`, label: `Q${q} ${year}` }));
  return Array.from({ length: 12 }, (_, i) => ({
    key: `${year}-${String(i + 1).padStart(2, '0')}`,
    label: monthHeaderLabel(year, i),
  }));
}

/** Parse typed input. Currency accepts $ and commas; percent accepts "82", "82%" or "-19%". Stored as the percent number (82 = 82%). */
export function parseFinancialInput(raw: string): number | null {
  const s = raw.replace(/[$,%\s]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (s === '') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error('Enter a number');
  return n;
}

/** Excel-style display: "$#,##0" for currency, "0%" for percent. */
export function formatFinancial(value: number, format: FinancialFormat): string {
  if (format === 'percent') return `${Math.round(value)}%`;
  if (format === 'number') return value.toLocaleString('en-US', { maximumFractionDigits: 1 });
  const r = Math.round(value);
  return `${r < 0 ? '-' : ''}$${Math.abs(r).toLocaleString('en-US')}`;
}
