import { describe, expect, it } from 'vitest';
import {
  accountForItem,
  buildAccountBreakdown,
  defaultAccountForCategory,
  forwardWeeks,
  matchBankAccounts,
  weeklyTransferNet,
  withDefaultAccount,
  withOccurrenceChange,
  withOccurrenceDeleted,
  type AccountTransfer,
  type BankAccountRecord,
} from '../accountBreakdown';
import { buildFinanceWeeklyBalance } from '../financeWeeklyBalanceCore';
import { computeCashflowKpis } from '../cashflowKpis';
import { buildDealProjectedCashFlows } from '../dealProjections';
import type { ScheduledCashFlow } from '../scheduledCashFlows';

const TODAY = '2026-12-27'; // Sunday; the current week ends Friday Jan 1.

const bank = (realm_id: string, name: string, current_balance: number): BankAccountRecord => ({
  realm_id,
  qb_id: name,
  name,
  account_type: 'Bank',
  active: true,
  current_balance,
  synced_at: '2026-12-26T17:00:00Z',
});

const BANKS = [
  bank('123146077561874', 'Chase Checking #8630', 5_000),
  bank('123146077561874', 'M&T Checking for Business (0054) - 8', 1_000),
  bank('123146077561874', 'Tax Reserve Account #1390', 0),
  bank('193514877331929', 'Chase Checking #2681', 20_000),
  bank('193514877331929', 'QuickBooks Checking Account', 9_980),
  bank('9341451968897660', 'Chase Ckg x0661', 3_000),
  bank('9341451968897660', 'Cash', 0),
  bank('9130350272677286', 'Chase Checking #3965', 40),
];

const item = (over: Partial<ScheduledCashFlow> & { date?: string }): ScheduledCashFlow => {
  const { date = '2027-01-05', ...rest } = over;
  return {
    id: 'i1',
    company_id: 'co',
    account: 'Operating Acc. 8630',
    category: 'Payroll Expense',
    amount: 1_000,
    frequency_type: 'one_time',
    frequency_config: { one_time_date: date },
    flow_type: 'cash_out',
    start_date: date,
    end_date: null,
    notes: null,
    ...rest,
  };
};

const transfer = (over: Partial<AccountTransfer> = {}): AccountTransfer => ({
  id: 't1',
  company_id: 'co',
  from_account: '5LCA 2681',
  to_account: 'Operating Acc. 8630',
  amount: 10_000,
  frequency_type: 'one_time',
  frequency_config: { one_time_date: '2027-01-06' },
  start_date: '2027-01-06',
  end_date: null,
  notes: null,
  ...over,
});

const ITEMS = [
  item({ id: 'payroll', amount: 4_000, date: '2027-01-05' }),
  item({ id: 'finserv', account: '5LFS 0661', category: 'FinServ Revenue', flow_type: 'cash_in', amount: 2_500, date: '2027-01-12' }),
  item({
    id: 'rent',
    category: 'Office & Admin',
    amount: 200,
    frequency_type: 'weekly',
    frequency_config: { day_of_week: 2 },
    start_date: '2026-12-01',
  }),
  item({ id: 'later', account: '5LCA 2681', category: 'Retainers', flow_type: 'cash_in', amount: 10_000, date: '2027-01-29' }),
];

const build = (items: ScheduledCashFlow[], transfers: AccountTransfer[] = [], banks = BANKS) => {
  const { weeklyWithScheduled } = buildFinanceWeeklyBalance({ combinedScheduledItems: items, weeklyOverrides: {}, todayISO: TODAY });
  const weeks = forwardWeeks(weeklyWithScheduled, 8, TODAY);
  return {
    weekly: weeklyWithScheduled,
    weeks,
    breakdown: buildAccountBreakdown({
      bankAccounts: banks,
      items,
      transfers,
      weeks,
      todayISO: TODAY,
      combinedWeekly: weeklyWithScheduled,
    }),
  };
};

const row = (b: ReturnType<typeof build>['breakdown'], label: string) => b.rows.find((r) => r.label === label)!;
const endings = (b: ReturnType<typeof build>['breakdown'], label: string) => row(b, label).weeks.map((w) => w.endingBalance);

describe('which account an item belongs to', () => {
  it('uses the category default, after resolving aliases', () => {
    expect(defaultAccountForCategory('FinServ Revenue')).toBe('5LFS 0661');
    for (const c of ['Retainers', 'Retainer', 'Milestones', 'Milestone', 'Closing Fees', 'Debt Advisory Revenue']) {
      expect(defaultAccountForCategory(c)).toBe('5LCA 2681');
    }
    for (const c of ['Referral Fees', 'Technology Revenue', 'Payroll - Salaries', 'Other']) {
      expect(defaultAccountForCategory(c)).toBe('Operating Acc. 8630');
    }
  });

  it('sends a deal closing fee to 5LCA and a FinServ item without an account to 5LFS', () => {
    const [closing] = buildDealProjectedCashFlows(
      [{ id: 'd1', company: 'Acme', value: 1_000_000, stage: 'closed-won', success_fee_percent: 2, projected_close_date: '2027-01-15' }],
      [],
    );
    expect(closing.account).toBe('Acme');
    expect(accountForItem(closing)).toBe('5LCA 2681');
    expect(accountForItem(item({ account: '', category: 'FinServ Revenue' }))).toBe('5LFS 0661');
  });

  it('keeps an account picked by hand', () => {
    expect(accountForItem(item({ account: 'M&T Acc.', category: 'FinServ Revenue' }))).toBe('M&T Acc.');
  });

  it('fills the default on a new row only, never over a picked or saved account', () => {
    const blank = { account: 'Operating Acc. 8630', category: '' };
    expect(withDefaultAccount(blank, 'FinServ Revenue').account).toBe('5LFS 0661');
    expect(withDefaultAccount({ ...blank, _accountPicked: true }, 'FinServ Revenue').account).toBe('Operating Acc. 8630');
    expect(withDefaultAccount({ ...blank, id: 'saved' }, 'FinServ Revenue').account).toBe('Operating Acc. 8630');
  });
});

describe('matching QuickBooks bank accounts', () => {
  it('shows an unmatched account as its own row and hides it only at zero', () => {
    const rows = matchBankAccounts(BANKS);
    expect(rows.map((r) => r.label)).toEqual([
      'Operating Acc. 8630', 'M&T Acc.', 'Tax Acc. 1390', '5LCA 2681', '5LFS 0661', '5LT 3965', 'QuickBooks Checking Account',
    ]);
    expect(rows.find((r) => r.label === 'Tax Acc. 1390')!.balanceNow).toBe(0);
  });

  it('marks a listed account missing from QuickBooks as unknown, not $0', () => {
    const rows = matchBankAccounts(BANKS.filter((b) => !b.name.includes('3965')));
    expect(rows.find((r) => r.label === '5LT 3965')).toMatchObject({ balanceNow: null, quickbooksName: null });
  });

  it('keeps the newest copy when two people synced the same account', () => {
    const rows = matchBankAccounts([
      bank('193514877331929', 'Chase Checking #2681', 1),
      { ...bank('193514877331929', 'Chase Checking #2681', 2), synced_at: '2026-12-27T00:00:00Z' },
    ]);
    expect(rows.filter((r) => r.quickbooksName === 'Chase Checking #2681').map((r) => r.balanceNow)).toEqual([2]);
  });
});

describe('the combined forecast is unaffected', () => {
  const totals = (weekly: ReturnType<typeof build>['weekly']) => JSON.stringify(weekly);

  it('is identical with transfers present', () => {
    const without = build(ITEMS);
    const before = totals(without.weekly);
    const withTransfers = build(ITEMS, [transfer(), transfer({ id: 't2', to_account: 'M&T Acc.' })]);
    expect(totals(withTransfers.weekly)).toBe(before);
    expect(totals(without.weekly)).toBe(before);
    expect(withTransfers.breakdown.combinedEndingCash).toEqual(without.breakdown.combinedEndingCash);
  });

  it('is identical after the account correction', () => {
    const uncorrected = ITEMS.map((i) => ({ ...i, account: 'Operating Acc. 8630' }));
    expect(totals(build(ITEMS).weekly)).toBe(totals(build(uncorrected).weekly));
  });
});

describe('transfers', () => {
  it('moves $10,000 between two accounts and nothing else', () => {
    const base = build(ITEMS);
    const moved = build(ITEMS, [transfer()]);
    const delta = (label: string) => endings(moved.breakdown, label).map((v, i) => v! - endings(base.breakdown, label)[i]!);
    expect(delta('5LCA 2681')).toEqual([0, -10_000, -10_000, -10_000, -10_000, -10_000, -10_000, -10_000, -10_000]);
    expect(delta('Operating Acc. 8630')).toEqual([0, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 10_000]);
    expect(moved.breakdown.total).toEqual(base.breakdown.total);
    const kpi = (w: typeof moved.weekly) => computeCashflowKpis(w, 8, 1, TODAY);
    expect(kpi(moved.weekly).cashIn).toBe(kpi(base.weekly).cashIn);
    expect(kpi(moved.weekly).cashOut).toBe(kpi(base.weekly).cashOut);
    expect(weeklyTransferNet([transfer()], moved.weeks)[moved.weeks[1].weekKey]).toEqual({
      '5LCA 2681': -10_000,
      'Operating Acc. 8630': 10_000,
    });
  });

  it('lists the amount separately when the To account is not in QuickBooks', () => {
    const banks = BANKS.filter((b) => !b.name.includes('3965'));
    const base = build(ITEMS, [], banks).breakdown;
    const moved = build(ITEMS, [transfer({ to_account: '5LT 3965' })], banks).breakdown;
    expect(endings(moved, '5LCA 2681')[1]).toBe(endings(base, '5LCA 2681')[1]! - 10_000);
    const missing = row(moved, '5LT 3965');
    expect(missing.weeks.map((w) => w.endingBalance)).toEqual([null, null, null, null, null, null, null, null, null]);
    expect(missing.weeks[1].movements).toEqual([expect.objectContaining({ amount: 10_000, kind: 'transfer_in' })]);
  });

  const weekly = transfer({
    amount: 500,
    frequency_type: 'weekly',
    frequency_config: { day_of_week: 3 },
    start_date: '2026-12-30',
  });

  it('repeats a recurring transfer every week', () => {
    const { breakdown } = build(ITEMS, [weekly]);
    expect(row(breakdown, '5LCA 2681').weeks.map((w) => w.netTransfers)).toEqual([-500, -500, -500, -500, -500, -500, -500, -500, -500]);
    expect(row(breakdown, 'Operating Acc. 8630').weeks.map((w) => w.netTransfers)).toEqual([500, 500, 500, 500, 500, 500, 500, 500, 500]);
  });

  it('removes a deleted occurrence from both accounts', () => {
    const edited = { ...weekly, frequency_config: withOccurrenceDeleted(weekly, '2027-01-06') };
    const { breakdown } = build(ITEMS, [edited]);
    expect(row(breakdown, '5LCA 2681').weeks.map((w) => w.netTransfers)).toEqual([-500, 0, -500, -500, -500, -500, -500, -500, -500]);
    expect(row(breakdown, 'Operating Acc. 8630').weeks.map((w) => w.netTransfers)).toEqual([500, 0, 500, 500, 500, 500, 500, 500, 500]);
  });

  it('changes the date and amount of one occurrence only', () => {
    const edited = {
      ...weekly,
      frequency_config: withOccurrenceChange(weekly, { date: '2027-01-06', originalDate: '2027-01-06' }, { date: '2027-01-14', amount: 900 }),
    };
    const { breakdown } = build(ITEMS, [edited]);
    expect(row(breakdown, '5LCA 2681').weeks.map((w) => w.netTransfers)).toEqual([-500, 0, -1_400, -500, -500, -500, -500, -500, -500]);
  });
});

describe('projected balances', () => {
  it('counts every item dated after today exactly once', () => {
    const items = [
      ...ITEMS,
      item({ id: 'past', amount: 77, date: '2026-12-26' }),
      item({ id: 'today', amount: 88, date: TODAY }),
    ];
    const { breakdown, weeks } = build(items);
    const counted = breakdown.rows.flatMap((r) => r.weeks.flatMap((w) => w.movements.map((m) => `${m.sourceId}@${m.date}`)));
    const last = weeks[weeks.length - 1].weekEnding;
    expect(last).toBe('2027-02-26');
    expect(counted.sort()).toEqual(
      ['payroll@2027-01-05', 'finserv@2027-01-12', 'later@2027-01-29', 'rent@2026-12-29', 'rent@2027-01-05', 'rent@2027-01-12', 'rent@2027-01-19', 'rent@2027-01-26', 'rent@2027-02-02', 'rent@2027-02-09', 'rent@2027-02-16', 'rent@2027-02-23'].sort(),
    );
    expect(endings(breakdown, 'Operating Acc. 8630')).toEqual([4_800, 600, 400, 200, 0, -200, -400, -600, -800]);
  });

  it('keeps items on an account that is not in QuickBooks', () => {
    const { breakdown } = build(ITEMS, [], BANKS.filter((b) => !b.name.includes('0661')));
    const missing = row(breakdown, '5LFS 0661');
    expect(missing.balanceNow).toBeNull();
    expect(missing.weeks.flatMap((w) => w.movements.map((m) => m.amount))).toEqual([2_500]);
  });

  it('totals the accounts and reports the difference from the combined forecast', () => {
    const { breakdown } = build(ITEMS);
    expect(breakdown.total.balanceNow).toBe(39_020);
    expect(breakdown.difference[0]).toBe(breakdown.total.endingBalances[0] - breakdown.combinedEndingCash[0]!);
    expect(breakdown.lastSyncedAt).toBe('2026-12-26T17:00:00Z');
  });
});
