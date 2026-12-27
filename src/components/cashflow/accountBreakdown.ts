/**
 * Finance > Cash Flow "By bank account": balances per account, planned
 * transfers between accounts, and which account a cash-flow item belongs to.
 *
 * Pure (no React, no IO) so the page and the connector's get_cashflow_metrics
 * share one definition. It never changes the combined forecast: it only reads
 * the same scheduled items the forecast uses. All dates and occurrence amounts
 * come from generateOccurrences / getOccurrenceAmount.
 */
import {
  ACCOUNT_OPTIONS,
  DAY_OF_WEEK_LABELS,
  generateOccurrences,
  getOccurrenceAmount,
  getOriginalOccurrenceDate,
  resolveCategoryAlias,
  type FrequencyConfig,
  type FrequencyType,
  type ScheduledCashFlow,
} from './scheduledCashFlows';
import type { WeeklyData } from './types';

export type AccountName = (typeof ACCOUNT_OPTIONS)[number];

export const TRANSFER_CATEGORY = 'Internal Transfer';

/** One planned transfer (one record, shown as money out of one account and into another). */
export interface AccountTransfer {
  id: string;
  company_id: string;
  from_account: string;
  to_account: string;
  amount: number;
  frequency_type: FrequencyType;
  frequency_config: FrequencyConfig;
  start_date: string | null;
  end_date: string | null;
  notes: string | null;
}

/** A synced `quickbooks_accounts` row (read only). */
export interface BankAccountRecord {
  realm_id: string;
  qb_id?: string | null;
  name: string;
  account_type?: string | null;
  active?: boolean | null;
  current_balance: number | string | null;
  synced_at: string | null;
}

/* ------------------------------------------------------------------ */
/* Which account an item belongs to                                     */
/* ------------------------------------------------------------------ */

export function isAccountName(value: unknown): value is AccountName {
  return (ACCOUNT_OPTIONS as readonly string[]).includes(value as string);
}

export function defaultAccountForCategory(category: string): AccountName {
  const canonical = resolveCategoryAlias(category || '');
  if (canonical === 'FinServ Revenue') return '5LFS 0661';
  if (canonical === 'Retainers' || canonical === 'Milestones' || canonical === 'Closing Fees') return '5LCA 2681';
  return 'Operating Acc. 8630';
}

/**
 * The account picked by hand wins. Deal projections and saved cash-in rows
 * store the deal name in `account`, so they fall back to the category default.
 */
export function accountForItem(item: { account: string; category: string }): AccountName {
  return isAccountName(item.account) ? item.account : defaultAccountForCategory(item.category);
}

/**
 * Set a Configure row's category. A new row follows the category's default
 * account until one is picked; a saved row's account never changes by itself.
 */
export function withDefaultAccount<T extends { id?: string; account: string; category: string; _accountPicked?: boolean }>(
  row: T,
  category: string,
): T {
  const follow = !row.id && !row._accountPicked && !!category;
  return { ...row, category, ...(follow ? { account: defaultAccountForCategory(category) } : {}) };
}

/* ------------------------------------------------------------------ */
/* Matching QuickBooks bank accounts                                    */
/* ------------------------------------------------------------------ */

const OPERATING_REALM = '123146077561874';

/** In display order. Matchers are tried in turn (an account number beats a looser name). */
const ACCOUNT_MATCHERS: Array<{ account: AccountName; realmId: string; matchers: RegExp[] }> = [
  { account: 'Operating Acc. 8630', realmId: OPERATING_REALM, matchers: [/8630/] },
  { account: 'M&T Acc.', realmId: OPERATING_REALM, matchers: [/m\s*&\s*t/i] },
  { account: 'Tax Acc. 1390', realmId: OPERATING_REALM, matchers: [/1390/, /tax/i] },
  { account: '5LCA 2681', realmId: '193514877331929', matchers: [/2681/] },
  { account: '5LFS 0661', realmId: '9341451968897660', matchers: [/0661/] },
  { account: '5LT 3965', realmId: '9130350272677286', matchers: [/3965/] },
];

export interface BankAccountRow {
  key: string;
  /** One of the six planning accounts, or null for another QuickBooks bank account. */
  account: AccountName | null;
  label: string;
  quickbooksName: string | null;
  /** null = not in QuickBooks. A real $0 stays 0. */
  balanceNow: number | null;
  syncedAt: string | null;
}

const toBalance = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function matchBankAccounts(records: BankAccountRecord[]): BankAccountRow[] {
  // The same QuickBooks account can be synced by more than one person: keep the newest copy.
  const latest = new Map<string, BankAccountRecord>();
  for (const r of records) {
    if ((r.account_type ?? 'Bank') !== 'Bank' || r.active === false) continue;
    const key = `${r.realm_id}:${r.qb_id ?? r.name}`;
    const prev = latest.get(key);
    if (!prev || String(r.synced_at ?? '') > String(prev.synced_at ?? '')) latest.set(key, r);
  }
  const unused = new Map(Array.from(latest.entries()).sort(([, a], [, b]) => a.name.localeCompare(b.name)));

  const listed: BankAccountRow[] = ACCOUNT_MATCHERS.map(({ account, realmId, matchers }) => {
    let found: [string, BankAccountRecord] | undefined;
    for (const re of matchers) {
      found = Array.from(unused.entries()).find(([, r]) => r.realm_id === realmId && re.test(r.name));
      if (found) break;
    }
    if (found) unused.delete(found[0]);
    const record = found?.[1];
    return {
      key: account,
      account,
      label: account,
      quickbooksName: record?.name ?? null,
      balanceNow: record ? toBalance(record.current_balance) : null,
      syncedAt: record?.synced_at ?? null,
    };
  });

  const others: BankAccountRow[] = Array.from(unused.entries())
    .filter(([, r]) => toBalance(r.current_balance) !== 0)
    .map(([key, r]) => ({
      key: `qb:${key}`,
      account: null,
      label: r.name,
      quickbooksName: r.name,
      balanceNow: toBalance(r.current_balance),
      syncedAt: r.synced_at,
    }));

  return [...listed, ...others];
}

/* ------------------------------------------------------------------ */
/* Dates and occurrences                                                */
/* ------------------------------------------------------------------ */

const parseDay = (iso: string) => new Date(`${iso}T00:00:00`);
const formatDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function addDays(iso: string, days: number): string {
  const d = parseDay(iso);
  d.setDate(d.getDate() + days);
  return formatDay(d);
}

/** The Saturday–Friday week (as used by the weekly grid) that contains `iso`. */
export function weekOf(iso: string): BreakdownWeek {
  const weekEnding = addDays(iso, (5 - parseDay(iso).getDay() + 7) % 7);
  return { weekKey: addDays(weekEnding, -6), weekEnding };
}

export interface BreakdownWeek {
  weekKey: string;
  weekEnding: string;
}

/** Current week through `weeksFuture`, taken from the weekly grid's own weeks. */
export function forwardWeeks(weekly: WeeklyData, weeksFuture: number, todayISO: string): BreakdownWeek[] {
  const all = Object.keys(weekly)
    .sort()
    .map((weekKey) => {
      const ending = (weekly[weekKey] as { week_ending?: unknown }).week_ending;
      return { weekKey, weekEnding: typeof ending === 'string' ? ending : weekKey };
    });
  const current = all.findIndex((w) => w.weekEnding >= todayISO);
  if (current < 0) return [];
  return all.slice(current, current + 1 + Math.max(0, weeksFuture));
}

export function transferAsScheduled(t: AccountTransfer): ScheduledCashFlow {
  return {
    id: t.id,
    company_id: t.company_id,
    account: t.from_account,
    category: TRANSFER_CATEGORY,
    amount: Number(t.amount) || 0,
    frequency_type: t.frequency_type,
    frequency_config: t.frequency_config || {},
    flow_type: 'cash_out',
    start_date: t.start_date,
    end_date: t.end_date,
    notes: t.notes,
  };
}

export interface TransferOccurrence {
  date: string;
  /** The date the series generated, before any one-off move. */
  originalDate: string;
  amount: number;
}

export function transferOccurrences(t: AccountTransfer, from: string, to: string): TransferOccurrence[] {
  if (from > to) return [];
  const entry = transferAsScheduled(t);
  return generateOccurrences(entry, parseDay(from), parseDay(to))
    .sort()
    .map((date) => ({
      date,
      originalDate: getOriginalOccurrenceDate(entry, date),
      amount: getOccurrenceAmount(entry, date),
    }));
}

export type MovementKind = 'cash_in' | 'cash_out' | 'transfer_in' | 'transfer_out';

export interface AccountMovement {
  account: string;
  date: string;
  /** Positive = money into the account. */
  amount: number;
  description: string;
  category: string;
  kind: MovementKind;
  /** Id of the scheduled item or transfer behind the line. */
  sourceId: string;
  originalDate?: string;
}

/** Every scheduled item and transfer side dated within [from, to]. */
export function accountMovements(
  items: ScheduledCashFlow[],
  transfers: AccountTransfer[],
  from: string,
  to: string,
): AccountMovement[] {
  if (from > to) return [];
  const out: AccountMovement[] = [];
  for (const item of items) {
    const account = accountForItem(item);
    const isIn = item.flow_type === 'cash_in';
    for (const date of generateOccurrences(item, parseDay(from), parseDay(to))) {
      const amount = getOccurrenceAmount(item, date);
      out.push({
        account,
        date,
        amount: isIn ? amount : -amount,
        description: item.notes || item.category,
        category: item.category,
        kind: isIn ? 'cash_in' : 'cash_out',
        sourceId: item.id,
      });
    }
  }
  for (const t of transfers) {
    const note = t.notes ? ` — ${t.notes}` : '';
    for (const occ of transferOccurrences(t, from, to)) {
      const base = { date: occ.date, category: TRANSFER_CATEGORY, sourceId: t.id, originalDate: occ.originalDate };
      out.push({
        ...base,
        account: t.from_account,
        amount: -occ.amount,
        description: `Transfer to ${t.to_account}${note}`,
        kind: 'transfer_out',
      });
      out.push({
        ...base,
        account: t.to_account,
        amount: occ.amount,
        description: `Transfer from ${t.from_account}${note}`,
        kind: 'transfer_in',
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------------------------------------------ */
/* Projected balances                                                   */
/* ------------------------------------------------------------------ */

const cents = (n: number) => Math.round(n * 100) / 100 || 0;
const sum = (values: number[]) => cents(values.reduce((s, v) => s + v, 0));
const isTransfer = (m: AccountMovement) => m.kind === 'transfer_in' || m.kind === 'transfer_out';

export interface AccountWeek extends BreakdownWeek {
  /** null when the account is not in QuickBooks. */
  endingBalance: number | null;
  /** All scheduled money in and out this week, transfers included. */
  netChange: number;
  netTransfers: number;
  movements: AccountMovement[];
}

export interface AccountBalanceRow extends BankAccountRow {
  weeks: AccountWeek[];
}

export interface AccountBreakdown {
  weeks: BreakdownWeek[];
  rows: AccountBalanceRow[];
  total: { balanceNow: number; endingBalances: number[] };
  combinedEndingCash: Array<number | null>;
  /** Total of the accounts minus the combined forecast. */
  difference: Array<number | null>;
  lastSyncedAt: string | null;
}

export interface AccountBreakdownInput {
  bankAccounts: BankAccountRecord[];
  items: ScheduledCashFlow[];
  transfers: AccountTransfer[];
  weeks: BreakdownWeek[];
  todayISO: string;
  combinedWeekly?: WeeklyData;
}

/**
 * Balance now from QuickBooks, plus everything dated after today up to each
 * week's end. Beginning/Ending Cash overrides are deliberately not applied.
 */
export function buildAccountBreakdown({
  bankAccounts,
  items,
  transfers,
  weeks,
  todayISO,
  combinedWeekly,
}: AccountBreakdownInput): AccountBreakdown {
  const lastEnd = weeks.length ? weeks[weeks.length - 1].weekEnding : todayISO;
  const movements = accountMovements(items, transfers, addDays(todayISO, 1), lastEnd).filter((m) => m.date > todayISO);
  const accounts = matchBankAccounts(bankAccounts);

  const rows: AccountBalanceRow[] = accounts.map((row) => {
    const mine = row.account ? movements.filter((m) => m.account === row.account) : [];
    let running = row.balanceNow;
    let previousEnd = todayISO;
    return {
      ...row,
      weeks: weeks.map((week) => {
        const inWeek = mine.filter((m) => m.date > previousEnd && m.date <= week.weekEnding);
        previousEnd = week.weekEnding;
        const netChange = sum(inWeek.map((m) => m.amount));
        if (running !== null) running = cents(running + netChange);
        return {
          ...week,
          endingBalance: running,
          netChange,
          netTransfers: sum(inWeek.filter(isTransfer).map((m) => m.amount)),
          movements: inWeek,
        };
      }),
    };
  });

  const known = rows.filter((r) => r.balanceNow !== null);
  const total = {
    balanceNow: sum(known.map((r) => r.balanceNow as number)),
    endingBalances: weeks.map((_, i) => sum(known.map((r) => r.weeks[i].endingBalance as number))),
  };
  const combinedEndingCash = weeks.map((w) => {
    const value = (combinedWeekly?.[w.weekKey] as Record<string, unknown> | undefined)?.['ENDING CASH'];
    return value === undefined || value === null ? null : Number(value);
  });
  const synced = rows.map((r) => r.syncedAt).filter((s): s is string => !!s).sort();

  return {
    weeks,
    rows,
    total,
    combinedEndingCash,
    difference: combinedEndingCash.map((v, i) => (v === null ? null : cents(total.endingBalances[i] - v))),
    lastSyncedAt: synced[0] ?? null,
  };
}

/** Projected balance of one account at the end of the week containing `date`. */
export function projectedBalanceAt(
  account: string,
  date: string,
  input: Omit<AccountBreakdownInput, 'weeks' | 'combinedWeekly'>,
): number | null {
  const breakdown = buildAccountBreakdown({ ...input, weeks: [weekOf(date)] });
  return breakdown.rows.find((r) => r.account === account)?.weeks[0]?.endingBalance ?? null;
}

/**
 * Display-only figures for the weekly grid's Internal Transfers rows: each
 * account's net per week. Never added to the combined weekly data.
 */
export function weeklyTransferNet(
  transfers: AccountTransfer[],
  weeks: BreakdownWeek[],
): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {};
  if (!transfers.length || !weeks.length) return out;
  const ordered = [...weeks].sort((a, b) => a.weekKey.localeCompare(b.weekKey));
  const movements = accountMovements([], transfers, ordered[0].weekKey, ordered[ordered.length - 1].weekEnding);
  for (const m of movements) {
    const week = ordered.find((w) => m.date >= w.weekKey && m.date <= w.weekEnding);
    if (!week) continue;
    const row = (out[week.weekKey] ??= {});
    row[m.account] = cents((row[m.account] ?? 0) + m.amount);
  }
  return out;
}

/** The connector's `by_account` block. */
export function toAccountBreakdownPayload(b: AccountBreakdown) {
  return {
    balances_last_synced: b.lastSyncedAt,
    accounts: b.rows.map((r) => ({
      account: r.label,
      quickbooks_account: r.quickbooksName,
      balance_now: r.balanceNow,
      weekly: r.weeks.map((w) => ({
        week_ending: w.weekEnding,
        ending_balance: w.endingBalance,
        net_change: w.netChange,
        net_transfers: w.netTransfers,
      })),
    })),
    total: {
      balance_now: b.total.balanceNow,
      weekly: b.weeks.map((w, i) => ({ week_ending: w.weekEnding, ending_balance: b.total.endingBalances[i] })),
    },
    difference_from_combined_forecast: b.weeks.map((w, i) => ({
      week_ending: w.weekEnding,
      combined_ending_cash: b.combinedEndingCash[i],
      difference: b.difference[i],
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Editing transfers                                                    */
/* ------------------------------------------------------------------ */

export type TransferDraft = Omit<AccountTransfer, 'id' | 'company_id'>;

export function validateTransfer(draft: TransferDraft): string | null {
  if (!draft.from_account || !draft.to_account) return 'Choose both accounts';
  if (draft.from_account === draft.to_account) return 'From and To must be different accounts';
  if (!(Number(draft.amount) > 0)) return 'Amount must be greater than 0';
  const date = draft.frequency_type === 'one_time' ? draft.frequency_config.one_time_date : draft.start_date;
  if (!date) return 'Choose a date';
  if (draft.end_date && draft.frequency_type !== 'one_time' && draft.end_date < date) return 'End date is before the start date';
  return null;
}

export type TransferRepeat = Extract<FrequencyType, 'one_time' | 'weekly' | 'monthly_day' | 'monthly_first' | 'monthly_last'>;

/** Schedule fields for a transfer, in the same shapes scheduled cash flows use. */
export function transferSchedule(
  repeats: TransferRepeat,
  date: string,
  weekday: number,
  endDate: string | null,
): Pick<AccountTransfer, 'frequency_type' | 'frequency_config' | 'start_date' | 'end_date'> {
  const base = { frequency_type: repeats, start_date: date || null, end_date: repeats === 'one_time' ? null : endDate };
  if (repeats === 'one_time') return { ...base, frequency_config: { one_time_date: date } };
  if (repeats === 'weekly') return { ...base, frequency_config: { day_of_week: weekday } };
  if (repeats === 'monthly_day') {
    return { ...base, frequency_config: { day_of_month: date ? parseDay(date).getDate() : 1 } };
  }
  return { ...base, frequency_config: { ordinal_day_of_week: weekday } };
}

/** Change the amount and/or date of one occurrence of a recurring transfer. */
export function withOccurrenceChange(
  t: AccountTransfer,
  occurrence: { date: string; originalDate: string },
  change: { date: string; amount: number },
): FrequencyConfig {
  const config = t.frequency_config || {};
  const amounts = { ...(config.amount_overrides || {}) };
  delete amounts[occurrence.date];
  delete amounts[occurrence.originalDate];
  amounts[change.date] = change.amount;
  const dates = { ...(config.date_overrides || {}) };
  if (change.date === occurrence.originalDate) delete dates[occurrence.originalDate];
  else dates[occurrence.originalDate] = change.date;
  return { ...config, amount_overrides: amounts, date_overrides: dates };
}

/** Remove one occurrence; it disappears from both accounts because there is one record. */
export function withOccurrenceDeleted(t: AccountTransfer, originalDate: string): FrequencyConfig {
  const config = t.frequency_config || {};
  return { ...config, excluded_dates: Array.from(new Set([...(config.excluded_dates || []), originalDate])) };
}

export function formatAccountMoney(value: number): string {
  const text = Math.abs(value).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value <= -0.005 ? `-${text}` : text;
}

export function formatDayLabel(iso: string, withYear = false): string {
  return parseDay(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' } : {}) });
}

export function describeSchedule(t: AccountTransfer): string {
  const config = t.frequency_config || {};
  if (t.frequency_type === 'one_time') {
    const date = config.one_time_date ?? t.start_date;
    return date ? formatDayLabel(date, true) : 'No date';
  }
  const rule =
    t.frequency_type === 'weekly'
      ? `Weekly on ${DAY_OF_WEEK_LABELS[config.day_of_week ?? 1]}`
      : t.frequency_type === 'monthly_day'
        ? `Monthly on day ${config.day_of_month ?? 1}`
        : `Monthly, ${t.frequency_type === 'monthly_last' ? 'last' : 'first'} ${DAY_OF_WEEK_LABELS[config.ordinal_day_of_week ?? 1]}`;
  const from = t.start_date ? ` from ${formatDayLabel(t.start_date, true)}` : '';
  const to = t.end_date ? ` to ${formatDayLabel(t.end_date, true)}` : '';
  return `${rule}${from}${to}`;
}
