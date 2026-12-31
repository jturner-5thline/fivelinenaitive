import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@lovable.dev/mcp-js', () => ({ defineTool: (t: unknown) => t }));
vi.mock('../supabase', () => ({ requireAuth: vi.fn(() => null), supabaseForUser: vi.fn(), textResult: (data: unknown) => data, errorResult: (message: string) => ({ isError: true, message }) }));
import { buildMasterPlan, masterPlanCatalog, normalizeTargetUpdates, HEADCOUNT_COMPANY_ID } from '../masterPlan';
import writeTool from '../tools/upsert-master-plan-targets';
import targetsTool from '../tools/get-metric-targets';
import { supabaseForUser } from '../supabase';

const debt = (row: string) => `plan:financials:debt-schedule:${row}`;
const SERVICE = 'plan:financials:firm:debt-service';
const OVERRIDE = 'plan:financials:firm:debt-service-override';
const ctx = {} as Parameters<typeof writeTool.handler>[1];
const t = (metric_key: string, period_month: string, target_value: number, scenario = 'operating') => ({ metric_key, period_month, target_value, scenario });
const saved = [
  t(SERVICE, '2027-01', 4200), t(SERVICE, '2027-02', 4200), t(SERVICE, '2027-03', 4200),
  t(debt('amex-loc-payments'), '2027-02', 500), t(debt('credit-cards-expense-payments'), '2027-02', 40), t(debt('credit-cards-additional-payments'), '2027-02', 60),
  t(debt('amex-loc-payments'), '2027-03', 500), t(OVERRIDE, '2027-03', 0),
  t(debt('amex-loc-balance'), '2027-01', 9000), t(debt('amex-loc-balance'), '2027-03', 8000),
  t(debt('amex-loc-payments'), '2027-01', 111, 'reach'), t(OVERRIDE, '2027-02', 77, 'reach'),
];

type Scenario = 'operating' | 'reach';
const financials = (scenario: Scenario) => buildMasterPlan(saved, [], 2027, 'both', 'financials', scenario).tabs[0];
const cell = (scenario: Scenario, section: string, row: string, period: string) =>
  financials(scenario).sections.find((s) => s.key === section)!.rows.find((r) => r.key === row)!.cells.find((c) => c.period === period)! as Record<string, unknown>;
const schedule = (scenario: Scenario, row: string, period: string) => cell(scenario, 'debt-schedule', row, period);
const service = (scenario: Scenario, period: string) => cell(scenario, 'firm', 'debt-service', period);

describe('get_master_plan Debt Schedule', () => {
  it('is the last Financials section, below OPEX & Partner Comp, with flags, quarter rules and calculation text', () => {
    const sections = masterPlanCatalog()[0].sections;
    expect(sections.slice(-2).map((s) => s.label)).toEqual(['OPEX & Partner Comp', 'Debt Schedule']);
    const rows = sections.at(-1)!.rows;
    expect(rows).toHaveLength(32);
    expect(rows[0]).toMatchObject({ label: 'AMEX LOC Balance', metric_key: debt('amex-loc-balance'), editable: true, quarterly_rule: 'last-month' });
    expect(rows.find((r) => r.key === 'amex-loc-payments')).toMatchObject({ editable: true, quarterly_rule: 'sum-months' });
    for (const key of ['credit-cards-payments', 'employee-backpay-balance', 'employee-backpay-payments', 'total-debt-balance', 'total-debt-payments'])
      expect(rows.find((r) => r.key === key)).toMatchObject({ editable: false, derived: true, metric_keys: [], calculation: expect.stringMatching(/^Calculated: /) });
    expect(sections.at(-2)!.rows.map((r) => [r.label, r.shared_across_scenarios])).toEqual([['OPEX: Core', true], ['OPEX: Discretionary', true], ['Debt Service', false], ['Partner Comp', true]]);
  });
  it('keeps Operating and Reach apart, with no fallback for blank Reach cells', () => {
    expect(schedule('operating', 'amex-loc-payments', '2027-01').value).toBeNull();
    expect(schedule('reach', 'amex-loc-payments', '2027-01').value).toBe(111);
    expect(schedule('reach', 'amex-loc-payments', '2027-02').value).toBeNull();
    expect(schedule('reach', 'amex-loc-balance', '2027-01').value).toBeNull();
    expect(schedule('reach', 'total-debt-balance', '2027-Q1').value).toBeNull();
  });
  it('derives read-only quarters: last month for balances, sum for payments', () => {
    expect(schedule('operating', 'amex-loc-balance', '2027-Q1')).toMatchObject({ value: 8000, editable: false, derived: true });
    expect(schedule('operating', 'amex-loc-payments', '2027-Q1')).toMatchObject({ value: 1000, editable: false });
    expect(schedule('operating', 'total-debt-payments', '2027-02')).toMatchObject({ value: 600, editable: false, derived: true });
    expect(schedule('operating', 'total-debt-payments', '2027-Q1').value).toBe(1100);
    expect(schedule('operating', 'total-debt-balance', '2027-Q1').value).toBe(8000);
  });
  it('returns the displayed Debt Service with its source, calculated and override values per plan', () => {
    expect(service('operating', '2027-01')).toMatchObject({ value: 4200, source: 'saved', calculated_value: null, override_value: null, editable: true });
    expect(service('operating', '2027-02')).toMatchObject({ value: 560, source: 'calculated', calculated_value: 560, override_value: null });
    expect(service('operating', '2027-03')).toMatchObject({ value: 0, source: 'override', calculated_value: 500, override_value: 0 });
    expect(service('operating', '2027-Q1')).toMatchObject({ value: 4760, editable: false, derived: true });
    expect(service('reach', '2027-01')).toMatchObject({ value: 111, source: 'calculated' });
    expect(service('reach', '2027-02')).toMatchObject({ value: 77, source: 'override', calculated_value: null, override_value: 77 });
    expect(service('reach', '2027-03')).toMatchObject({ value: 4200, source: 'saved' });
  });
});

describe('upsert_master_plan_targets Debt Schedule and Debt Service', () => {
  const rpc = vi.fn();
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: { updated: 1 }, error: null });
    const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(async () => ({ data: { company_id: HEADCOUNT_COMPANY_ID }, error: null })) };
    vi.mocked(supabaseForUser).mockReturnValue({ from: () => q, auth: { getUser: async () => ({ data: { user: { id: 'u', email: 'jturner@5thline.co' } }, error: null }) }, rpc } as unknown as ReturnType<typeof supabaseForUser>);
  });
  it.each(['operating', 'reach'] as const)('writes Debt Service as the %s override only, keeping 0 and null', async (scenario) => {
    for (const value of [1500, 0, null]) {
      await writeTool.handler({ updates: [{ metric_key: SERVICE, period: '2027-01', value }], cadence_changes: undefined, scenario, dry_run: true, confirm: false, change_reason: undefined }, ctx);
      expect(rpc).toHaveBeenLastCalledWith('mcp_write_master_plan', expect.objectContaining({ p_scenario: scenario, p_updates: [{ metric_key: OVERRIDE, metric_label: 'Financials · OPEX & Partner Comp · Debt Service override', period: '2027-01', value }] }));
    }
  });
  it('accepts entered Debt Schedule rows in both plans', () => {
    for (const scenario of ['operating', 'reach'] as const)
      expect(normalizeTargetUpdates([{ metric_key: debt('niki-backpay-balance'), period: '2028-12', value: 0 }], scenario)).toEqual([{ metric_key: debt('niki-backpay-balance'), metric_label: 'Financials · Debt Schedule · Niki Backpay Balance', period: '2028-12', value: 0 }]);
  });
  it('rejects calculated rows, quarters, negative figures and unknown rows', () => {
    for (const row of ['credit-cards-payments', 'employee-backpay-balance', 'employee-backpay-payments', 'total-debt-balance', 'total-debt-payments'])
      expect(() => normalizeTargetUpdates([{ metric_key: debt(row), period: '2027-01', value: 1 }])).toThrow(/calculated row/);
    for (const metric_key of [debt('amex-loc-balance'), debt('amex-loc-payments'), SERVICE, OVERRIDE]) {
      expect(() => normalizeTargetUpdates([{ metric_key, period: '2027-Q1', value: 1 }])).toThrow(/entered monthly/);
      expect(() => normalizeTargetUpdates([{ metric_key, period: '2027-01', value: -1 }])).toThrow(/zero or a positive/);
    }
    expect(() => normalizeTargetUpdates([{ metric_key: debt('made-up'), period: '2027-01', value: 1 }])).toThrow(/Unknown/);
  });
});

describe('get_metric_targets Debt Service', () => {
  const read = async (args: { metric_key?: string; month_from?: string; month_to?: string }) => {
    const rows = saved.filter((r) => r.scenario === 'operating').map((r, i) => ({ ...r, id: String(i), company_id: 'c' }));
    const query = (data: unknown[]) => {
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'like', 'not', 'gte', 'lte', 'order', 'limit']) q[m] = () => q;
      q.range = async (from: number) => ({ data: from === 0 ? data : [], error: null });
      q.then = (resolve: (v: unknown) => void) => resolve({ data, error: null });
      return q;
    };
    let reads = 0;
    vi.mocked(supabaseForUser).mockReturnValue({
      // With a metric_key or not, the first targets read is the general one; later ones are the paged reads.
      from: (table: string) => (table === 'insights_metric_targets' ? query(reads++ === 0 ? [] : rows) : query([])),
    } as unknown as ReturnType<typeof supabaseForUser>);
    const result = await targetsTool.handler({ metric_key: args.metric_key, month_from: args.month_from, month_to: args.month_to }, ctx) as unknown as { targets: Array<Record<string, unknown>> };
    return result.targets.map((r) => [r.metric_key, r.period_month, r.target_value, r.source]);
  };
  it('returns the displayed Operating value, not the stored row', async () => {
    expect(await read({ metric_key: SERVICE })).toEqual([[SERVICE, '2027-01', 4200, 'saved'], [SERVICE, '2027-02', 560, 'calculated'], [SERVICE, '2027-03', 0, 'override']]);
    expect(await read({ metric_key: SERVICE, month_from: '2027-02', month_to: '2027-02' })).toEqual([[SERVICE, '2027-02', 560, 'calculated']]);
  });
});
