import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@lovable.dev/mcp-js', () => ({ defineTool: (t: unknown) => t }));
vi.mock('../supabase', () => ({ requireAuth: vi.fn(() => null), supabaseForUser: vi.fn(), textResult: (data: unknown) => data, errorResult: (message: string) => ({ isError: true, message }) }));
import { buildMasterPlan, normalizeCadenceChanges, normalizeTargetUpdates, HEADCOUNT_COMPANY_ID } from '../masterPlan';
import writeTool from '../tools/upsert-master-plan-targets';
import readTool from '../tools/get-master-plan';
import targetsTool from '../tools/get-metric-targets';
import { supabaseForUser } from '../supabase';

const key = (row: string) => `plan:brand-awareness:${row}`;
const ctx = {} as Parameters<typeof writeTool.handler>[1];
const settings = [
  { metric_key: key('seo-clicks'), cadence: 'monthly' }, { metric_key: key('linkedin-followers'), cadence: 'monthly' },
  { metric_key: key('brand-perception'), cadence: 'semiannual' }, { metric_key: key('deal-announcements'), cadence: 'annual' },
];
const saved = [
  { metric_key: key('seo-clicks'), period_month: '2027-01', target_value: 10, scenario: 'operating' },
  { metric_key: key('seo-clicks'), period_month: '2027-02', target_value: 20, scenario: 'operating' },
  { metric_key: key('linkedin-followers'), period_month: '2027-Q1', target_value: 500, scenario: 'operating' },
  { metric_key: key('brand-perception'), period_month: '2027-H1', target_value: 7, scenario: 'operating' },
  { metric_key: key('deal-announcements'), period_month: '2027', target_value: 3, scenario: 'operating' },
];
const rpc = vi.fn();
/** A thenable query that returns the given rows once; records the filters applied. */
function query(rows: unknown[], log: unknown[][] = []) {
  const q: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'like', 'not', 'gte', 'lt', 'lte', 'order', 'limit']) q[m] = vi.fn((...args: unknown[]) => { log.push([m, ...args]); return q; });
  q.range = vi.fn(async (from: number) => ({ data: from === 0 ? rows : [], error: null }));
  q.maybeSingle = vi.fn(async () => ({ data: { company_id: HEADCOUNT_COMPANY_ID }, error: null }));
  q.then = (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
  return q;
}
beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: { updated: 1 }, error: null });
  vi.mocked(supabaseForUser).mockReset();
});

const brandRow = (row: string, plan: ReturnType<typeof buildMasterPlan>) => plan.tabs.find(t => t.key === 'brand-awareness')!.sections[0].rows.find(r => r.key === row)!;
const cellsOf = (row: string, plan: ReturnType<typeof buildMasterPlan>) => Object.fromEntries(brandRow(row, plan).cells.map(c => [c.period, c]));
const cadences = Object.fromEntries(settings.map(s => [s.metric_key, s.cadence])) as Parameters<typeof buildMasterPlan>[6];

describe('get_master_plan Brand Awareness', () => {
  it('returns every period type with cadence, rollup and applicability', () => {
    const plan = buildMasterPlan(saved, [], 2027, 'both', undefined, 'operating', cadences);
    const tab = plan.tabs.find(t => t.key === 'brand-awareness')!;
    expect(tab.columns).toHaveLength(19);
    expect(tab.sections[0].rows).toHaveLength(14);
    expect(brandRow('seo-clicks', plan)).toMatchObject({ metric_key: key('seo-clicks'), cadence: 'monthly', rollup: 'sum', format: 'number' });
    expect(cellsOf('seo-clicks', plan)['2027-Q1']).toMatchObject({ value: 30, editable: false, derived: true });
    expect(cellsOf('seo-clicks', plan)['2027-03']).toMatchObject({ value: null, editable: true, applicable: true });
    // Saved setting beats the default: followers are monthly here, so the old quarter value is not shown.
    expect(brandRow('linkedin-followers', plan)).toMatchObject({ cadence: 'monthly' });
    expect(cellsOf('linkedin-followers', plan)['2027-Q1']).toMatchObject({ value: null, derived: true });
    expect(cellsOf('brand-perception', plan)['2027-Q1']).toMatchObject({ value: null, applicable: false, editable: false });
    expect(cellsOf('brand-perception', plan)['2027-H1']).toMatchObject({ value: 7, editable: true });
    expect(cellsOf('deal-announcements', plan)['2027']).toMatchObject({ value: 3, editable: true });
  });
  it('limits semiannual and annual to this tab and ignores the scenario', () => {
    const annual = buildMasterPlan(saved, [], 2027, 'annual', undefined, 'reach', cadences);
    expect(annual.tabs.map(t => t.key)).toEqual(['brand-awareness']);
    expect(annual.tabs[0].columns.map(c => c.key)).toEqual(['2027']);
    expect(cellsOf('deal-announcements', annual)['2027'].value).toBe(3);
    expect(() => buildMasterPlan(saved, [], 2027, 'semiannual', 'financials')).toThrow(/brand-awareness/);
  });
  it('reads saved cadences and includes the year-only period in the database range', async () => {
    const log: unknown[][] = [];
    vi.mocked(supabaseForUser).mockReturnValue({
      auth: { getUser: async () => ({ data: { user: { id: 'u', email: 'jturner@5thline.co' } }, error: null }) },
      from: (table: string) => table === 'insights_metric_targets' ? query(saved, log) : table === 'master_plan_row_settings' ? query(settings) : table === 'company_members' ? query([]) : query([]),
    } as unknown as ReturnType<typeof supabaseForUser>);
    const result = await readTool.handler({ tab: 'brand-awareness', year: 2027, period_type: 'both', scenario: 'operating' }, ctx) as unknown as ReturnType<typeof buildMasterPlan>;
    expect(log).toContainEqual(['gte', 'period_month', '2027']);
    expect(brandRow('linkedin-followers', result)).toMatchObject({ cadence: 'monthly' });
  });
});

describe('upsert_master_plan_targets Brand Awareness', () => {
  const write = (args: Partial<Parameters<typeof writeTool.handler>[0]>) => writeTool.handler({ updates: undefined, cadence_changes: undefined, dry_run: true, confirm: false, change_reason: undefined, scenario: 'operating', ...args } as Parameters<typeof writeTool.handler>[0], ctx);
  const client = () => vi.mocked(supabaseForUser).mockReturnValue({ auth: { getUser: async () => ({ data: { user: { id: 'u', email: 'jturner@5thline.co' } }, error: null }) }, from: () => query([]), rpc } as unknown as ReturnType<typeof supabaseForUser>);

  it('accepts half-year and year periods for these rows only', () => {
    expect(normalizeTargetUpdates([{ metric_key: key('brand-perception'), period: '2027-H2', value: 8 }, { metric_key: key('deal-announcements'), period: '2028', value: 2 }])).toEqual([
      { metric_key: key('brand-perception'), metric_label: 'Brand Awareness · Brand perception', period: '2027-H2', value: 8 },
      { metric_key: key('deal-announcements'), metric_label: 'Brand Awareness · Deal announcements', period: '2028', value: 2 },
    ]);
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:financials:debt:revenue', period: '2027', value: 1 }])).toThrow(/only to Brand Awareness/);
    expect(() => normalizeTargetUpdates([{ metric_key: key('seo-clicks'), period: '2027-01', value: 1 }], 'reach')).toThrow(/single-plan/);
    expect(() => normalizeTargetUpdates([{ metric_key: key('email-open-rate'), period: '2027-Q1', value: 101 }])).toThrow(/100 or less/);
    expect(() => normalizeTargetUpdates([{ metric_key: key('made-up'), period: '2027-01', value: 1 }])).toThrow(/Unknown/);
  });
  it('sends cadence changes ahead of the values in one save call', async () => {
    client();
    await write({ cadence_changes: [{ metric_key: key('linkedin-followers'), cadence: 'monthly' }], updates: [{ metric_key: key('linkedin-followers'), period: '2027-02', value: 100 }] });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', expect.objectContaining({ p_kind: 'targets', p_dry_run: true, p_updates: [{ metric_key: key('linkedin-followers'), cadence: 'monthly' }, expect.objectContaining({ metric_key: key('linkedin-followers'), period: '2027-02', value: 100 })] }));
  });
  it('allows a cadence change on its own, keeps confirm-to-save and refuses other rows or Reach', async () => {
    client();
    await write({ cadence_changes: [{ metric_key: key('seo-clicks'), cadence: 'quarterly' }] });
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', expect.objectContaining({ p_updates: [{ metric_key: key('seo-clicks'), cadence: 'quarterly' }] }));
    rpc.mockClear();
    expect(await write({ cadence_changes: [{ metric_key: key('seo-clicks'), cadence: 'quarterly' }], dry_run: false })).toMatchObject({ isError: true });
    expect(await write({})).toMatchObject({ isError: true });
    expect(() => normalizeCadenceChanges([{ metric_key: 'plan:financials:debt:revenue', cadence: 'annual' }])).toThrow(/only to Brand Awareness/);
    expect(() => normalizeCadenceChanges([{ metric_key: key('seo-clicks'), cadence: 'annual' }], 'reach')).toThrow(/single plan/);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('get_metric_targets Brand Awareness', () => {
  const run = async (args: { metric_key?: string; month_from?: string; month_to?: string }) => {
    const rows = [...saved, { metric_key: key('brand-perception'), period_month: '2027-H2', target_value: 9, scenario: 'operating' }];
    let targetReads = 0;
    vi.mocked(supabaseForUser).mockReturnValue({
      // The first targets read is the general one (Brand Awareness excluded), then the manual inputs, then Brand Awareness.
      from: (table: string) => table === 'master_plan_row_settings' ? query(settings) : table === 'metric_manual_inputs' ? query([]) : query(targetReads++ === 0 ? [] : rows),
    } as unknown as ReturnType<typeof supabaseForUser>);
    return await targetsTool.handler({ metric_key: args.metric_key, month_from: args.month_from, month_to: args.month_to }, ctx) as unknown as { targets: Array<{ period_month: string; cadence: string }>; brand_awareness_rows: Array<{ metric_key: string; cadence: string }> };
  };
  it('returns values with their cadence, leaving out ones in periods that no longer match', async () => {
    const result = await run({});
    expect(result.targets.map(t => [t.period_month, t.cadence])).toEqual([['2027-01', 'monthly'], ['2027-02', 'monthly'], ['2027-H1', 'semiannual'], ['2027', 'annual'], ['2027-H2', 'semiannual']]);
    expect(result.brand_awareness_rows).toHaveLength(4);
  });
  it('includes every half or year that overlaps the month range', async () => {
    expect((await run({ month_from: '2027-03', month_to: '2027-06' })).targets.map(t => t.period_month)).toEqual(['2027-H1', '2027']);
    expect((await run({ month_from: '2027-12' })).targets.map(t => t.period_month)).toEqual(['2027', '2027-H2']);
  });
});
