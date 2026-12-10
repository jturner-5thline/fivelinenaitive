// Row definitions and balance-sheet lookups for the Insights "Liabilities &
// Debt Service" table, its drilldown history and the "Debt by Rating" chart.
// All three read rows through `extractRowValue`, so a row always sums the same
// QuickBooks accounts everywhere. Read-only: nothing here writes QuickBooks data.

export const LIAB_REALM_ADVISORS = '193514877331929'; // 5th Line Capital Advisors LLC
export const LIAB_REALM_CAPITAL = '123146077561874'; // 5th Line Capital, LLC (Parent)
export const LIAB_REALM_FINSERV = '9341451968897660'; // 5th Line Financial Services LLC

export interface LiabSource {
  realmId: string;
  /** Balance-sheet account rows, matched by exact name in this realm. */
  accountNames: string[];
}

export interface LiabRow {
  name: string;
  /** Accounts summed into this row; a row may draw on more than one realm. */
  sources?: LiabSource[];
  /** The realm's "Credit Cards" balance-sheet section subtotal. */
  qboAggregate?: { realmId: string; accountType: string };
}

export const LIAB_ROWS: LiabRow[] = [
  { name: 'SBA Loan', sources: [{ realmId: LIAB_REALM_CAPITAL, accountNames: ['SBA Loan 1 (SBA)', 'SBA Loan 2 (IC)'] }] },
  { name: 'Headway LOC', sources: [{ realmId: LIAB_REALM_ADVISORS, accountNames: ['Headway Capital Loan'] }] },
  { name: 'AMEX LOC', sources: [{ realmId: LIAB_REALM_CAPITAL, accountNames: ['Amex Credit Line'] }] },
  { name: 'M&T LOC', sources: [{ realmId: LIAB_REALM_CAPITAL, accountNames: ['M&T Line of Credit (96001)'] }] },
  {
    name: 'Other Loans',
    sources: [
      { realmId: LIAB_REALM_CAPITAL, accountNames: ['WAA Loan', 'Dimension Funding'] },
      // This note is booked in the Financial Services entity, not the Parent.
      { realmId: LIAB_REALM_FINSERV, accountNames: ['WAA Promissory Note (November 2025)'] },
    ],
  },
  { name: 'Partner loans', sources: [{ realmId: LIAB_REALM_CAPITAL, accountNames: ['Due to John Moffitt', 'Due to James Turner'] }] },
  { name: "CC's (Est.)", qboAggregate: { realmId: LIAB_REALM_CAPITAL, accountType: 'Credit Card' } },
];

export type DebtRating = 'A' | 'B' | 'C';
export const DEBT_RATING_BY_ACCOUNT: Record<string, DebtRating> = {
  'SBA Loan': 'A',
  'M&T LOC': 'A',
  'AMEX LOC': 'B',
  'Other Loans': 'B',
  'Partner loans': 'B',
  'Headway LOC': 'C',
  "CC's (Est.)": 'C',
};

/**
 * Walk a QBO balance sheet report tree and return the numeric value found
 * for the first row matching `predicate`. Returns null if not found.
 *
 * QBO report_data shape:
 *   { Rows: { Row: [ { type: "Data", ColData: [{id,value:name},{value:"123.45"}] }
 *                  | { type: "Section", group, Header, Summary, Rows: {...} } ] } }
 */
interface QboNode {
  type?: string;
  group?: string;
  ColData?: { value?: string }[];
  Summary?: { ColData?: { value?: string }[] };
  Rows?: { Row?: QboNode[] };
}

function walkBalanceSheetRows(
  node: QboNode | null | undefined,
  predicate: (row: QboNode) => number | null,
): number | null {
  if (!node || typeof node !== 'object') return null;
  const direct = predicate(node);
  if (direct !== null) return direct;
  const rows = node?.Rows?.Row;
  if (Array.isArray(rows)) {
    for (const child of rows) {
      const val = walkBalanceSheetRows(child, predicate);
      if (val !== null) return val;
    }
  }
  return null;
}

export function extractDataRowValue(report: unknown, accountName: string): number | null {
  return walkBalanceSheetRows(report as QboNode, (row) => {
    if (row?.type !== 'Data') return null;
    const cols = row?.ColData;
    if (!Array.isArray(cols) || cols.length < 2) return null;
    if (cols[0]?.value !== accountName) return null;
    const raw = cols[1]?.value;
    if (raw === undefined || raw === null || raw === '') return null;
    const num = Number(raw);
    return isNaN(num) ? null : num;
  });
}

export function extractSectionTotal(report: unknown, group: string): number | null {
  return walkBalanceSheetRows(report as QboNode, (row) => {
    if (row?.type !== 'Section' || row?.group !== group) return null;
    const raw = row?.Summary?.ColData?.[1]?.value;
    if (raw === undefined || raw === null || raw === '') return null;
    const num = Number(raw);
    return isNaN(num) ? null : num;
  });
}

/** Every realm whose balance sheet a row needs. */
export function liabRowRealmIds(row: LiabRow): string[] {
  const ids = row.sources?.map((s) => s.realmId) ?? [];
  if (row.qboAggregate) ids.push(row.qboAggregate.realmId);
  return Array.from(new Set(ids.filter(Boolean)));
}

/** Human-readable list of what a row sums, for the drilldown header. */
export function liabRowSourceLabel(row: LiabRow): string {
  if (row.qboAggregate) return 'Credit Cards (aggregate)';
  return (row.sources ?? []).flatMap((s) => s.accountNames).join(' + ');
}

/**
 * A row's balance from one balance sheet per realm (`reportFor(realmId)`).
 *  - Sums every listed account that appears on its realm's report.
 *  - An account absent from a report that did load counts as zero (for
 *    example a month-end before that loan existed).
 *  - Returns null when any needed realm's report is missing, so a row is shown
 *    as unavailable rather than understated, and when no account is found.
 */
export function extractRowValue(
  row: LiabRow,
  reportFor: (realmId: string) => unknown,
): number | null {
  if (row.qboAggregate) {
    const report = reportFor(row.qboAggregate.realmId);
    return report ? extractSectionTotal(report, 'CreditCards') : null;
  }
  if (!row.sources || row.sources.length === 0) return null;
  let sum = 0;
  let found = false;
  for (const source of row.sources) {
    const report = reportFor(source.realmId);
    if (!report) return null;
    for (const accountName of source.accountNames) {
      const value = extractDataRowValue(report, accountName);
      if (value === null) continue;
      sum += value;
      found = true;
    }
  }
  return found ? Math.round(sum * 100) / 100 : null;
}
