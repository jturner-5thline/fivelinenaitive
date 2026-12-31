/**
 * Master Plan Financials "Debt Schedule": firm-level monthly balances and payments, one set of values
 * per plan (Operating / Reach), stored as plan:financials:debt-schedule:{row}. Also the rule for the
 * Debt Service row in OPEX & Partner Comp: manual override, else calculated from this schedule, else
 * the previously saved shared value. The grid and the connector both calculate from here.
 */
import { DEBT_SERVICE_KEY, DEBT_SERVICE_OVERRIDE_KEY } from '@/lib/planScenario';
import { deriveQuarterValue, financialRowsFor, financialSectionLabel, type QuarterRule } from './financialsPlan';

export const DEBT_SCHEDULE_SECTION = { key: 'debt-schedule', label: 'Debt Schedule' } as const;
export const DEBT_SERVICE_OVERRIDE_ROW = 'debt-service-override';

export type DebtRowKind = 'balance' | 'payments';
export interface DebtRow {
  key: string;
  /** Full title, used by the connector and screen readers. */
  label: string;
  /** Title inside its item group on screen. */
  short: string;
  kind: DebtRowKind;
  /** Present on calculated rows: the rows added up. */
  sumOf?: string[];
  /** Indent level under the item title (0 = grand total). */
  level: 0 | 1 | 2;
}
export interface DebtGroup { key: string; label: string; rows: DebtRow[] }

const row = (key: string, label: string, short: string, kind: DebtRowKind, level: DebtRow['level'] = 1, sumOf?: string[]): DebtRow =>
  ({ key, label, short, kind, level, ...(sumOf ? { sumOf } : {}) });
const loan = (key: string, label: string): DebtGroup => ({
  key, label, rows: [row(`${key}-balance`, `${label} Balance`, 'Balance', 'balance'), row(`${key}-payments`, `${label} Payments`, 'Payments', 'payments')],
});

const BACKPAY_PEOPLE = [['niki', 'Niki'], ['flor', 'Flor'], ['paz', 'Paz'], ['scott', 'Scott']] as const;

export const DEBT_GROUPS: DebtGroup[] = [
  loan('amex-loc', 'AMEX LOC'),
  loan('headway', 'Headway'),
  loan('mt-loc', 'M&T LOC'),
  loan('revenued-sbg', 'Revenued / SBG'),
  loan('sba-loan', 'SBA Loan'),
  loan('jt-note', 'JT Note'),
  loan('jm-note', 'JM Note'),
  loan('scott-w-note', 'Scott W Note'),
  {
    key: 'credit-cards', label: 'Credit Cards', rows: [
      row('credit-cards-balance', 'Credit Cards Balance', 'Balance', 'balance'),
      row('credit-cards-payments', 'Credit Cards Total Payments', 'Total Payments', 'payments', 1, ['credit-cards-expense-payments', 'credit-cards-additional-payments']),
      row('credit-cards-expense-payments', 'Credit Cards Expense Payments', 'Expense Payments', 'payments', 2),
      row('credit-cards-additional-payments', 'Credit Cards Additional Payments', 'Additional Payments', 'payments', 2),
    ],
  },
  {
    key: 'employee-backpay', label: 'Employee Backpay', rows: [
      row('employee-backpay-balance', 'Employee Backpay Total Balance', 'Total Balance', 'balance', 1, BACKPAY_PEOPLE.map(([k]) => `${k}-backpay-balance`)),
      row('employee-backpay-payments', 'Employee Backpay Total Payments', 'Total Payments', 'payments', 1, BACKPAY_PEOPLE.map(([k]) => `${k}-backpay-payments`)),
      ...BACKPAY_PEOPLE.flatMap(([k, name]) => [
        row(`${k}-backpay-balance`, `${name} Backpay Balance`, `${name} Backpay · Balance`, 'balance', 2),
        row(`${k}-backpay-payments`, `${name} Backpay Payments`, `${name} Backpay · Payments`, 'payments', 2),
      ]),
    ],
  },
];

/** The item-level balance or payments row of a group: the first of that kind (Credit Cards and Backpay totals). */
const itemRowKey = (g: DebtGroup, kind: DebtRowKind) => g.rows.find((r) => r.kind === kind)!.key;
export const DEBT_TOTAL_ROWS: DebtRow[] = [
  row('total-debt-balance', 'Total Debt Balance', 'Total Debt Balance', 'balance', 0, DEBT_GROUPS.map((g) => itemRowKey(g, 'balance'))),
  row('total-debt-payments', 'Total Debt Payments', 'Total Debt Payments', 'payments', 0, DEBT_GROUPS.map((g) => itemRowKey(g, 'payments'))),
];
export const DEBT_ROWS: DebtRow[] = [...DEBT_GROUPS.flatMap((g) => g.rows), ...DEBT_TOTAL_ROWS];
export const DEBT_ENTRY_ROWS = DEBT_ROWS.filter((r) => !r.sumOf);
const BY_KEY = new Map(DEBT_ROWS.map((r) => [r.key, r]));
export const debtRow = (key: string) => BY_KEY.get(key);
export const debtMetricKey = (rowKey: string) => `plan:financials:${DEBT_SCHEDULE_SECTION.key}:${rowKey}`;

/** Balances show the quarter's last month; payments add up its months. */
export const debtQuarterRule = (r: DebtRow): QuarterRule => (r.kind === 'balance' ? 'last-month' : 'sum-months');
export const debtCalcText = (r: DebtRow) => `Calculated: ${r.sumOf!.map((k) => BY_KEY.get(k)!.label).join(' + ')}`;

/** Reads an entered Debt Schedule row for one month, inside one plan. */
export type DebtGet = (rowKey: string, month: string) => number | null | undefined;
const finite = (v: number | null | undefined): number | null => (v != null && Number.isFinite(v) ? v : null);
const cents = (n: number) => Math.round(n * 100) / 100;

/** Entered value, or for calculated rows the sum of the inputs: blanks ignored, blank only when all are blank. */
export function debtMonthValue(rowKey: string, month: string, get: DebtGet): number | null {
  const r = BY_KEY.get(rowKey);
  if (!r?.sumOf) return finite(get(rowKey, month));
  let total = 0; let any = false;
  for (const k of r.sumOf) { const v = debtMonthValue(k, month, get); if (v != null) { total += v; any = true; } }
  return any ? cents(total) : null;
}
/** Value for a YYYY-MM month or a YYYY-Qn quarter. */
export function debtPeriodValue(rowKey: string, period: string, get: DebtGet): number | null {
  if (!period.includes('Q')) return debtMonthValue(rowKey, period, get);
  const v = deriveQuarterValue(debtQuarterRule(BY_KEY.get(rowKey)!), (m) => debtMonthValue(rowKey, m, get), period);
  return v == null ? null : cents(v);
}

export const DEBT_SERVICE_CALC_TEXT = 'Total Debt Payments minus Credit Cards Expense Payments';
/**
 * Total Debt Payments less the card expense payments (already counted in OPEX). Null until at least one
 * Debt Schedule payment is entered for that month and plan.
 */
export function calculatedDebtService(month: string, get: DebtGet): number | null {
  const total = debtMonthValue('total-debt-payments', month, get);
  if (total == null) return null;
  return cents(total - (finite(get('credit-cards-expense-payments', month)) ?? 0));
}

export type DebtServiceSource = 'override' | 'calculated' | 'saved';
export interface DebtServiceValue { value: number | null; source: DebtServiceSource | null; calculated: number | null; override: number | null }
/** Displayed Debt Service for one month and plan: override, else calculated, else the saved shared value. */
export function resolveDebtService(override: number | null | undefined, calculated: number | null, saved: number | null | undefined): DebtServiceValue {
  const o = finite(override); const s = finite(saved);
  const source: DebtServiceSource | null = o != null ? 'override' : calculated != null ? 'calculated' : s != null ? 'saved' : null;
  return { value: o ?? calculated ?? s, source, calculated, override: o };
}

export interface PlanCellRow { metric_key: string; period_month: string | null; target_value: number | null }
/** Displayed Debt Service for every month with anything to show, from one plan's stored rows plus the shared saved rows. */
export function debtServiceByMonth(rows: PlanCellRow[]): Map<string, DebtServiceValue> {
  const prefix = debtMetricKey('');
  const stored = new Map<string, number | null>();
  const months = new Set<string>();
  for (const r of rows) {
    const relevant = r.metric_key === DEBT_SERVICE_KEY || r.metric_key === DEBT_SERVICE_OVERRIDE_KEY || r.metric_key.startsWith(prefix);
    if (!relevant || !r.period_month || r.period_month.includes('Q')) continue;
    stored.set(`${r.metric_key}|${r.period_month}`, r.target_value == null ? null : Number(r.target_value));
    months.add(r.period_month);
  }
  const out = new Map<string, DebtServiceValue>();
  for (const month of [...months].sort()) {
    const get: DebtGet = (k, m) => stored.get(`${debtMetricKey(k)}|${m}`);
    const cell = resolveDebtService(stored.get(`${DEBT_SERVICE_OVERRIDE_KEY}|${month}`), calculatedDebtService(month, get), stored.get(`${DEBT_SERVICE_KEY}|${month}`));
    if (cell.value != null) out.set(month, cell);
  }
  return out;
}

/** True for cells that only accept zero or a positive number: Debt Schedule entries and the Debt Service override. */
export const isNonNegativePlanKey = (metricKey: string) => metricKey.startsWith(debtMetricKey('')) || metricKey === DEBT_SERVICE_OVERRIDE_KEY || metricKey === DEBT_SERVICE_KEY;
export const NON_NEGATIVE_MESSAGE = 'Enter zero or a positive number';

/** The saved label of a Financials cell, for any section including this one. */
export function financialsCellLabel(section: string, rowKey: string): string {
  if (section === DEBT_SCHEDULE_SECTION.key) return `Financials · ${DEBT_SCHEDULE_SECTION.label} · ${BY_KEY.get(rowKey)?.label}`;
  const label = rowKey === DEBT_SERVICE_OVERRIDE_ROW ? 'Debt Service override' : financialRowsFor(section).find((r) => r.key === rowKey)?.label;
  return `Financials · ${financialSectionLabel(section)} · ${label}`;
}
