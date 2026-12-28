import { describe, expect, it } from 'vitest';
import { excludeOffTrackFees, offTrackNote, type OffTrackContext } from '../offTrackExclusion';
import { generateOccurrences, type ScheduledCashFlow } from '../scheduledCashFlows';
import { buildFinanceWeeklyBalance, composeCombinedScheduledItems } from '../financeWeeklyBalanceCore';
import { buildAccountBreakdown, forwardWeeks } from '../accountBreakdown';
import { buildDealProjectedCashFlows, DEAL_PROJECTION_SELECT } from '../dealProjections';

const TODAY = '2026-12-28';
const context: OffTrackContext = {
  pipelineIds: ['active'],
  defaultPipelineId: 'active',
  deals: [
    { id: 'gabb', company: 'Gabb Wireless', status: 'off-track', pipeline_id: 'active' },
    { id: 'ott', company: 'Otto', status: 'off-track', pipeline_id: null },
    { id: 'paro', company: 'Paro', status: 'on-track', pipeline_id: 'active' },
    { id: 'dev', company: 'CCHGD', status: 'off-track', pipeline_id: 'development' },
  ],
  aliases: [{ deal_id: 'gabb', alias: 'GW Holdings' }],
};

const entry = (id: string, over: Partial<ScheduledCashFlow>): ScheduledCashFlow => ({
  id,
  company_id: 'co',
  account: '5LCA 2681',
  category: 'Closing Fees',
  amount: 1000,
  frequency_type: 'one_time',
  frequency_config: {},
  flow_type: 'cash_in',
  start_date: '2027-01-15',
  end_date: null,
  notes: null,
  ...over,
});
const run = (items: ScheduledCashFlow[], cashIn: Array<{ id: string; deal_id: string | null }> = [], ctx = context) =>
  excludeOffTrackFees(items, ctx, cashIn, TODAY);
const ids = (items: ScheduledCashFlow[]) => items.map((i) => i.id);

describe('Off Track fees in Cash Flow', () => {
  it('leaves out deal projections dated today or later and keeps past ones', () => {
    const items = [
      entry('deal:gabb:closing', { start_date: TODAY }),
      entry('deal:gabb:retainer', { category: 'Retainers', start_date: '2026-12-27' }),
      entry('deal:paro:closing', {}),
      entry('deal:dev:closing', {}),
    ];
    const out = run(items);
    expect(ids(out.items)).toEqual(['deal:gabb:retainer', 'deal:paro:closing', 'deal:dev:closing']);
    expect(out.excludedDeals).toEqual(['Gabb Wireless']);
  });

  it('reads status for projections', () => {
    expect(DEAL_PROJECTION_SELECT.split(', ')).toContain('status');
  });

  it('leaves out cash-in items linked to the deal', () => {
    const out = run(
      [entry('cashin:a', { category: 'Milestones' }), entry('cashin:b', {})],
      [{ id: 'a', deal_id: 'gabb' }, { id: 'b', deal_id: 'paro' }],
    );
    expect(ids(out.items)).toEqual(['cashin:b']);
    expect([...out.excludedCashInIds]).toEqual(['a']);
  });

  it('matches manual fee entries on the whole company name or alias', () => {
    const items = [
      entry('name', { notes: "Gabb Wireless's closing" }),
      entry('alias', { category: 'Retainers', notes: 'gw holdings retainer' }),
      entry('part', { notes: 'Elliotto closing fee' }),
      entry('word', { notes: 'Otto closing fee' }),
      entry('two', { notes: 'Gabb Wireless and Paro split' }),
      entry('referral', { category: 'Referral Fees', notes: 'Gabb Wireless referral' }),
    ];
    expect(ids(run(items).items)).toEqual(['part', 'two', 'referral']);
  });

  describe.each(['i-Genie', 'Dover Capital'])('%s, which also has a FinServ deal of the same name', (company) => {
    const withDeals = (...deals: OffTrackContext['deals']): OffTrackContext => ({ ...context, deals, aliases: [] });
    const active = (status: string | null, id = 'active-deal') => ({ id, company, status, pipeline_id: 'active' });
    const finserv = (status: string | null, id = 'finserv-deal') => ({ id, company, status, pipeline_id: 'finserv' });
    const fees = () => (['Closing Fees', 'Milestones', 'Retainers'] as const).map((category) =>
      entry(category, { category, notes: `${company} fee` }));

    it('leaves out manual fees when the Active Deals deal is Off Track', () => {
      const out = run(fees(), [], withDeals(active('off-track'), finserv('on-track')));
      expect(out.items).toEqual([]);
      expect(out.excludedDeals).toEqual([company]);
    });

    it('keeps them when only the FinServ deal is Off Track', () => {
      const out = run(fees(), [], withDeals(active('on-track'), finserv('off-track')));
      expect(out.items).toEqual(fees());
      expect(out.excludedDeals).toEqual([]);
    });

    it('keeps them when several Active Deals deals are left', () => {
      const ctx = withDeals(active('off-track'), active('off-track', 'second'), finserv('on-track'));
      expect(run(fees(), [], ctx).items).toEqual(fees());
    });

    it('keeps them when no Active Deals deal is left', () => {
      const ctx = withDeals(finserv('off-track'), finserv('off-track', 'second'));
      expect(run(fees(), [], ctx).items).toEqual(fees());
    });

    it('narrows a shared alias the same way', () => {
      const ctx = { ...withDeals(active('off-track'), finserv('on-track')), aliases: [
        { deal_id: 'active-deal', alias: 'Project Falcon' }, { deal_id: 'finserv-deal', alias: 'Project Falcon' },
      ] };
      expect(run([entry('alias', { notes: 'Project Falcon retainer' })], [], ctx).items).toEqual([]);
    });

    it('still keeps FinServ revenue', () => {
      const revenue = [entry('revenue', { category: 'FinServ Revenue', notes: company })];
      expect(run(revenue, [], withDeals(active('off-track'), finserv('on-track'))).items).toEqual(revenue);
    });
  });

  it('never leaves out FinServ revenue or money going out', () => {
    const items = [
      entry('cashin:f', { category: 'FinServ Revenue' }),
      entry('out', { flow_type: 'cash_out', notes: 'Gabb Wireless refund' }),
      entry('finserv', { category: 'FinServ Revenue', notes: 'Gabb Wireless' }),
    ];
    const out = run(items, [{ id: 'f', deal_id: 'gabb' }]);
    expect(out.items).toEqual(items);
    expect(offTrackNote(out.excludedDeals)).toBe('');
  });

  it('shows no note when the only fees are in the past', () => {
    const out = run([entry('old', { start_date: '2026-12-01', notes: 'Gabb Wireless closing' })]);
    expect(out.excludedDeals).toEqual([]);
    expect(ids(out.items)).toEqual(['old']);
  });

  it('keeps the past part of a recurring entry without changing the saved row', () => {
    const series = entry('series', {
      category: 'Retainers', frequency_type: 'weekly', frequency_config: { day_of_week: 5 },
      start_date: '2026-12-04', end_date: '2027-02-26', notes: 'Gabb Wireless retainer',
    });
    const [kept] = run([series]).items;
    expect(generateOccurrences(kept, new Date(2026, 11, 1), new Date(2027, 2, 1))).toEqual(
      ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'],
    );
    expect(series.excluded_from).toBeUndefined();
    expect(series.end_date).toBe('2027-02-26');
  });

  it('brings everything back when the deal is no longer Off Track', () => {
    const items = [entry('deal:gabb:closing', {}), entry('name', { notes: 'Gabb Wireless closing' })];
    const recovered = { ...context, deals: context.deals.map((d) => (d.id === 'gabb' ? { ...d, status: 'at-risk' } : d)) };
    expect(run(items, [], recovered).items).toEqual(items);
  });

  it('takes the fees out of the weekly totals and the bank-account view', () => {
    const projected = buildDealProjectedCashFlows(
      [{ id: 'gabb', company: 'Gabb Wireless', value: 1_000_000, stage: 'Final Credit Items', retainer_fee: 5000,
         success_fee_percent: 2, projected_close_date: '2027-01-15', stage_entered_at: '2027-01-01T12:00:00Z' }],
      [],
    );
    const composed = composeCombinedScheduledItems({
      qbDerivedItems: [], dealProjectedItems: projected, scheduledItems: [], cashInDbItems: [], companyId: 'co',
    });
    const totals = (items: ScheduledCashFlow[]) => {
      const { weeklyWithScheduled } = buildFinanceWeeklyBalance({ combinedScheduledItems: items, weeklyOverrides: {}, todayISO: TODAY });
      const receipts = Object.values(weeklyWithScheduled)
        .filter((w) => String(w.week_ending) >= TODAY)
        .reduce((sum, w) => sum + Number(w['TOTAL RECEIPTS'] || 0), 0);
      const accounts = buildAccountBreakdown({
        bankAccounts: [{ realm_id: '193514877331929', qb_id: '1', name: '5LCA 2681', account_type: 'Bank', active: true, current_balance: 0, synced_at: null }],
        items, transfers: [], weeks: forwardWeeks(weeklyWithScheduled, 8, TODAY), todayISO: TODAY, combinedWeekly: weeklyWithScheduled,
      });
      return { receipts, account: accounts.rows.find((r) => r.key === '5LCA 2681')!.weeks.at(-1)!.endingBalance };
    };
    expect(totals(composed)).toEqual({ receipts: 25_000, account: 25_000 });
    expect(totals(run(composed).items)).toEqual({ receipts: 0, account: 0 });
  });

  it('writes the note the page shows', () => {
    expect(offTrackNote(['Gabb Wireless'])).toBe('Excluded: Gabb Wireless (Off Track)');
  });
});
