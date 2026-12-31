import { describe, expect, it, vi, beforeEach } from 'vitest';
vi.mock('@lovable.dev/mcp-js', () => ({ defineTool: (t: unknown) => t }));
vi.mock('../supabase', () => ({ requireAuth: vi.fn(() => null), supabaseForUser: vi.fn(), textResult: (data: unknown) => data, errorResult: (message: string) => ({ isError: true, message }) }));
import { assertMasterPlanAccess, buildMasterPlan, masterPlanCatalog, normalizeTargetUpdates, planPeriod, headcountMonth, headcountValue, HEADCOUNT_COMPANY_ID } from '../masterPlan';
import targetTool from '../tools/upsert-master-plan-targets';
import hcTool from '../tools/upsert-headcount';
import readTool from '../tools/get-master-plan';
import { requireAuth, supabaseForUser } from '../supabase';
import { HEADCOUNT_UNITS } from '@/lib/monthlyHeadcount';

const rpc = vi.fn();
const member = vi.fn();
const user = vi.fn();
function client() {
  const q = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: member };
  return { from: vi.fn(() => q), auth: { getUser: user }, rpc } as unknown as ReturnType<typeof supabaseForUser>;
}
const ctx = {} as Parameters<typeof targetTool.handler>[1];
const target = { metric_key: 'plan:financials:finserv:revenue', period: '2027-01', value: 125000 };
beforeEach(() => {
  vi.clearAllMocks(); member.mockResolvedValue({ data: { company_id: HEADCOUNT_COMPANY_ID }, error: null });
  user.mockResolvedValue({ data: { user: { id: 'user', email: 'jturner@5thline.co' } }, error: null });
  rpc.mockResolvedValue({ data: { updated: 1 }, error: null });
  vi.mocked(supabaseForUser).mockReturnValue(client());
});
describe('Master Plan catalog and calculations', () => {
  it('covers all six current tabs, without an All or hidden dashboard tab', () => {
    expect(buildMasterPlan([], [], undefined, 'both').tabs.map(t => t.key)).toEqual(['financials', 'entity-metrics', 'headcount', 'sales-dashboard', 'sales-bd-roi', 'brand-awareness']);
    expect(masterPlanCatalog()[0].sections.flatMap(s => s.rows).filter(r => r.editable)).toHaveLength(68); // 41 before the Debt Schedule's 27 entered rows
  });
  it('puts TTM rows on KPIs & Metrics by segment and Debt Advisory/FinServ on Sales Dashboard', () => {
    const cat = masterPlanCatalog();
    expect(cat[0].sections.flatMap(s => s.rows).filter(r => r.editable).some(r => r.key.startsWith('ttm-'))).toBe(false);
    const kpis = cat.find(t => t.key === 'entity-metrics')!;
    expect(kpis.sections.map(s => s.label)).toEqual(['Consolidated / Parent', 'FinServ', 'Debt Services', 'Tech']);
    expect(kpis.sections.flatMap(s => s.rows).filter(r => r.editable)).toHaveLength(17);
    expect(kpis.sections[0].rows.filter(r => r.editable)[0].metric_key).toBe('plan:financials:consolidated:ttm-avg-headcount');
    const sales = cat.find(t => t.key === 'sales-dashboard')!;
    expect(sales.sections.map(s => s.label)).toEqual(['FinServ', 'Debt Advisory']);
    expect(sales.sections.flatMap(s => s.rows)).toHaveLength(55); // 41 entered rows + 14 calculated YTD rows
  });
  it('reports conversion timing rows in months under their original keys', () => {
    const rows = masterPlanCatalog().find(t => t.key === 'sales-dashboard')!.sections.flatMap(s => s.rows).filter(r => r.key.startsWith('conv-days-'));
    expect(rows).toHaveLength(5);
    for (const r of rows) { expect(r).toMatchObject({ unit: 'months' }); expect(r.label).toContain('(months)'); expect(r.metric_key).toBe(`plan:consolidated-debt-pipeline:${r.key}`); }
    const saved = buildMasterPlan([{ metric_key: 'plan:consolidated-debt-pipeline:conv-days-proposal-engage', period_month: '2027-01', target_value: 1.5 }], [], 2027, 'monthly', 'sales-dashboard');
    expect(saved.tabs[0].sections.flatMap(s => s.rows).find(r => r.key === 'conv-days-proposal-engage')!.cells[0].value).toBe(1.5);
  });
  it('keeps monthly and quarterly figures separate and returns blanks as null', () => {
    const result = buildMasterPlan([{ metric_key: target.metric_key, period_month: '2027-01', target_value: 125000 }, { metric_key: target.metric_key, period_month: '2027-Q1', target_value: 450000 }], [], 2027, 'both', 'financials');
    const row = result.tabs[0].sections[1].rows[0];
    expect(row.cells.find(c => c.period === '2027-01')?.value).toBe(125000);
    expect(row.cells.find(c => c.period === '2027-Q1')?.value).toBe(450000);
    expect(row.cells.find(c => c.period === '2027-02')?.value).toBeNull();
    expect(result.tabs[0].columns[0].label).toBe('Jan-27');
    expect(result.row_titles_editable).toBe(false);
  });
  it('writes Sales Dashboard KPIs only to their own row and preserves explicit null clears', () => {
    const updates = normalizeTargetUpdates([{ metric_key: 'plan:consolidated-debt-pipeline:deals-signed', period: '2028-Q2', value: null }]);
    expect(updates.map(u => u.metric_key)).toEqual(['plan:consolidated-debt-pipeline:deals-signed']);
    expect(updates.every(u => u.value === null && u.period === '2028-Q2')).toBe(true);
  });
  it('rejects old Sales Dashboard and unknown row keys', () => {
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:sales-dashboard-v2:deals-signed', period: '2027-01', value: 2 }])).toThrow('Unknown');
    expect(() => normalizeTargetUpdates([{ ...target, metric_key: 'plan:financials:finserv:made-up' }])).toThrow('Unknown');
  });
  it('derives Headcount quarters from entered months and deducts the firm duplicate', () => {
    const hc = [{ realm_id: HEADCOUNT_UNITS[0].realmId, month: '2027-01-01', headcount: 3 }, { realm_id: HEADCOUNT_UNITS[0].realmId, month: '2027-02-01', headcount: 5 }, { realm_id: HEADCOUNT_UNITS[1].realmId, month: '2027-01-01', headcount: 2 }];
    const tab = buildMasterPlan([], hc, 2027, 'both', 'headcount').tabs[0];
    const rows = tab.sections[0].rows;
    expect(rows[0].cells.find(c => c.period === '2027-Q1')).toMatchObject({ value: 4, editable: false });
    expect(rows[4].cells.find(c => c.period === '2027-01')).toMatchObject({ value: 4, editable: false });
    expect(rows[0].cells.find(c => c.period === '2027-03')?.value).toBeNull();
  });
  it('validates periods, finite values, and headcount limits', () => {
    for (const p of ['2027-00','2027-13','2027-Q5','2025-12']) expect(planPeriod.safeParse(p).success).toBe(false);
    expect(headcountMonth.safeParse('2027-Q1').success).toBe(false);
    for (const v of [-1, 10000, 1.234, Infinity]) expect(headcountValue.safeParse(v).success).toBe(false);
    expect(headcountValue.parse(9999.99)).toBe(9999.99);
    expect(headcountValue.parse(null)).toBeNull();
  });
});
describe('Master Plan tool safety', () => {
  it('reads every page instead of truncating the target table at one page', async () => {
    const ranges = vi.fn().mockResolvedValueOnce({ data: Array.from({ length: 500 }, (_, i) => ({ metric_key: `legacy:${i}`, period_month: '2027-01', target_value: i })), error: null }).mockResolvedValueOnce({ data: [{ metric_key: target.metric_key, period_month: '2027-01', target_value: 125000 }], error: null });
    const targets = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), like: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: ranges };
    const hc = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gte: vi.fn().mockReturnThis(), lt: vi.fn().mockResolvedValue({ data: [], error: null }) };
    const sb = { auth: { getUser: user }, from: vi.fn((table: string) => table === 'insights_metric_targets' ? targets : table === 'monthly_entity_headcount' ? hc : { select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: member }) }) }) }) } as unknown as ReturnType<typeof supabaseForUser>;
    vi.mocked(supabaseForUser).mockReturnValue(sb);
    const result = await readTool.handler({ tab: 'financials', year: 2027, period_type: 'monthly', scenario: 'operating' }, ctx);
    expect(targets.in).toHaveBeenCalledWith('scenario', ['operating']);
    expect(ranges.mock.calls).toEqual([[0, 499], [500, 999]]);
    if (!result || typeof result !== 'object' || !('tabs' in result)) throw new Error('Expected Master Plan tabs');
    const tabs = result.tabs as ReturnType<typeof buildMasterPlan>['tabs'];
    expect(tabs[0].sections[1].rows[0].cells[0].value).toBe(125000);
  });
  it('defaults both write tools to dry-run and no approval', () => {
    expect(targetTool.inputSchema.dry_run.parse(undefined)).toBe(true);
    expect(hcTool.inputSchema.dry_run.parse(undefined)).toBe(true);
    expect(targetTool.inputSchema.confirm.parse(undefined)).toBe(false);
  });
  it('requires explicit confirmation before a real write', async () => {
    expect(await targetTool.handler({ updates: [target], dry_run: false, confirm: false, cadence_changes: undefined, change_reason: undefined, scenario: 'operating' }, ctx)).toMatchObject({ isError: true });
    expect(rpc).not.toHaveBeenCalled();
  });
  it('forwards canonical labels, dates and nulls into one atomic RPC', async () => {
    await targetTool.handler({ updates: [{ ...target, value: null }], dry_run: true, confirm: false, cadence_changes: undefined, change_reason: 'Preview', scenario: 'operating' }, ctx);
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', { p_kind: 'targets', p_updates: [{ ...target, value: null, metric_label: 'Financials · FinServ · Revenue' }], p_dry_run: true, p_confirm: false, p_reason: 'Preview', p_scenario: 'operating' });
  });
  it('rejects anonymous calls before any client or data access', async () => {
    vi.mocked(requireAuth).mockReturnValueOnce({ content: [], isError: true });
    await readTool.handler({ tab: undefined, year: undefined, period_type: 'both', scenario: 'operating' }, ctx);
    expect(supabaseForUser).not.toHaveBeenCalled();
  });
  it('rejects other-workspace callers, including allowlisted emails', async () => {
    member.mockResolvedValueOnce({ data: null, error: null });
    await expect(assertMasterPlanAccess(client(), true)).rejects.toThrow('membership');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('allows member reads but denies writes for non-editors', async () => {
    user.mockResolvedValue({ data: { user: { id: 'user', email: 'member@5thline.co' } }, error: null });
    await expect(assertMasterPlanAccess(client())).resolves.toBeUndefined();
    await expect(assertMasterPlanAccess(client(), true)).rejects.toThrow('editor access');
  });
  it('does not conceal database failures', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Audit insert denied' } });
    expect(await targetTool.handler({ updates: [target], dry_run: false, confirm: true, cadence_changes: undefined, change_reason: undefined, scenario: 'operating' }, ctx)).toEqual({ isError: true, message: 'Audit insert denied' });
  });
  it('preserves monthly headcount null clears and rejects duplicate cells', async () => {
    const input = { updates: [{ realm_id: HEADCOUNT_UNITS[0].realmId, month: '2027-02', value: null }], dry_run: true, confirm: false, change_reason: undefined };
    await hcTool.handler(input, ctx);
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', expect.objectContaining({ p_updates: input.updates, p_kind: 'headcount' }));
    rpc.mockClear();
    expect(await hcTool.handler({ ...input, updates: [...input.updates, ...input.updates] }, ctx)).toMatchObject({ isError: true });
    expect(rpc).not.toHaveBeenCalled();
  });
});
describe('calculated TTM sum rows', () => {
  it('keeps all five sum rows in Financials only for every group, preserving KPI efficiency rows', () => {
    const tabs = buildMasterPlan([], [], 2027, 'monthly').tabs;
    const financials = tabs.find(t => t.key === 'financials');
    const kpis = tabs.find(t => t.key === 'entity-metrics');
    if (!financials || !kpis) throw new Error('Missing Master Plan tabs');
    const sumKeys = ['ttm-sum-revenue', 'ttm-sum-gross-margin', 'ttm-sum-total-opex', 'ttm-sum-total-expenses', 'ttm-sum-net-operating-income'];
    for (const group of ['consolidated', 'finserv', 'debt', 'tech']) {
      expect(financials.sections.find(s => s.key === group)?.rows.filter(r => r.key.startsWith('ttm-sum-')).map(r => r.key)).toEqual(sumKeys);
      const rows = kpis.sections.find(s => s.key === group)?.rows;
      expect(rows?.map(r => r.key)).toEqual([
        ...(group === 'consolidated' ? ['ttm-avg-headcount'] : []),
        'ttm-revenue-per-head', 'ttm-gross-profit-per-head', 'ttm-operating-profit-per-head', 'ttm-operating-cashflow-per-head',
      ]);
    }
  });
  it('are read-only, computed from 2026 inputs for Jan 2027, and reject writes', () => {
    const targets = Array.from({ length: 12 }, (_, i) => ({ metric_key: 'plan:financials:debt:revenue', period_month: `2026-${String(i + 1).padStart(2, '0')}`, target_value: 10 }));
    const fin = buildMasterPlan(targets, [], 2027, 'monthly').tabs.find(t => t.key === 'financials')!;
    const row = fin.sections.find(s => s.key === 'debt')!.rows.find(r => r.key === 'ttm-sum-revenue')!;
    expect(row.editable).toBe(false);
    expect(row.cells[0].value).toBe(110); // Feb-26..Jan-27 = 11 × 10
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:financials:debt:ttm-sum-revenue', period: '2027-01', value: 1 }])).toThrow(/calculated/);
  });
});

describe('Cashflow from Ops and Ending Cash Balance', () => {
  const targets = [['2027-01', 100], ['2027-02', 50], ['2027-03', -30]].map(([period_month, target_value]) => ({ metric_key: 'plan:financials:consolidated:cashflow-from-ops', period_month: String(period_month), target_value: Number(target_value) }));
  const section = (group: string) => buildMasterPlan(targets, [], 2027, 'both').tabs.find(t => t.key === 'financials')!.sections.find(s => s.key === group)!;
  it('come after Margin % and before the TTM rows in all four sections', () => {
    for (const group of ['consolidated', 'finserv', 'debt', 'tech']) {
      const keys = section(group).rows.map(r => r.key);
      const i = keys.indexOf('margin-pct');
      expect(keys.slice(i, keys.indexOf('ytd-sum-revenue') + 1)).toEqual(['margin-pct', 'cashflow-from-ops', 'ending-cash-balance', ...(group === 'consolidated' ? ['adjusted-free-cash-balance'] : []), 'ytd-sum-revenue']);
    }
  });
  it('Cashflow from Ops: monthly editable, quarterly derived as the sum, never rolled up into Consolidated', () => {
    const row = section('consolidated').rows.find(r => r.key === 'cashflow-from-ops')!;
    const cell = (p: string) => row.cells.find(c => c.period === p)!;
    expect(cell('2027-02')).toMatchObject({ value: 50, editable: true });
    expect(cell('2027-Q1')).toMatchObject({ value: 120, editable: false, derived: true });
    expect(cell('2027-Q2').value).toBeNull();
    expect(section('finserv').rows.find(r => r.key === 'cashflow-from-ops')!.cells.every(c => c.value === null)).toBe(true);
    expect(normalizeTargetUpdates([{ metric_key: 'plan:financials:tech:cashflow-from-ops', period: '2027-01', value: 5 }])).toEqual([{ metric_key: 'plan:financials:tech:cashflow-from-ops', metric_label: 'Financials · Tech · Cashflow from Ops', period: '2027-01', value: 5 }]);
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:financials:tech:cashflow-from-ops', period: '2027-Q1', value: 5 }])).toThrow(/entered monthly/);
  });
  const cashKeys = [...['consolidated', 'finserv', 'debt', 'tech'].map(g => `plan:financials:${g}:ending-cash-balance`), 'plan:financials:consolidated:adjusted-free-cash-balance'];
  it('cash balance rows: months entered per scenario, quarter = last month, quarter writes refused', () => {
    for (const metric_key of cashKeys) {
      const t = (period_month: string, target_value: number, scenario: string) => ({ metric_key, period_month, target_value, scenario });
      const saved = [t('2027-01', 10, 'operating'), t('2027-02', 20, 'operating'), t('2027-03', 30, 'operating'), t('2027-03', 90, 'reach')];
      for (const [scenario, quarter] of [['operating', 30], ['reach', 90]] as const) {
        const [, , group, key] = metric_key.split(':');
        const row = buildMasterPlan(saved, [], 2027, 'both', 'financials', scenario).tabs[0].sections.find(s => s.key === group)!.rows.find(r => r.key === key)!;
        expect(row).toMatchObject({ editable: true, format: 'currency', quarterly_rule: 'last-month', metric_keys: [metric_key] });
        expect(row.cells.find(c => c.period === '2027-03')).toMatchObject({ value: quarter, editable: true });
        expect(row.cells.find(c => c.period === '2027-Q1')).toMatchObject({ value: quarter, editable: false, derived: true });
        expect(row.cells.find(c => c.period === '2027-Q2')!.value).toBeNull();
        expect(normalizeTargetUpdates([{ metric_key, period: '2027-01', value: -5 }], scenario)).toEqual([expect.objectContaining({ metric_key, value: -5 })]);
        expect(() => normalizeTargetUpdates([{ metric_key, period: '2027-Q1', value: 1 }], scenario)).toThrow(/entered monthly/);
      }
    }
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:financials:finserv:adjusted-free-cash-balance', period: '2027-01', value: 1 }])).toThrow(/Unknown/);
  });
  it('Channel Revenue sits under Fee Revenue with a YTD row, separate per scenario', () => {
    const metric_key = 'plan:consolidated-debt-pipeline:channel-revenue';
    const t = (period_month: string, target_value: number, scenario: string) => ({ metric_key, period_month, target_value, scenario });
    const saved = [t('2027-01', 100, 'operating'), t('2027-02', 50, 'operating'), t('2027-02', 7, 'reach')];
    for (const [scenario, ytd] of [['operating', 150], ['reach', 7]] as const) {
      const rows = buildMasterPlan(saved, [], 2027, 'monthly', 'sales-dashboard', scenario).tabs[0].sections.find(s => s.key === 'consolidated-debt-pipeline')!.rows;
      const i = rows.findIndex(r => r.key === 'channel-revenue');
      expect(rows.slice(i - 2, i + 2).map(r => r.label)).toEqual(['Fee Revenue', 'YTD Fee Revenue', 'Channel Revenue (net of partner share)', 'YTD Channel Revenue (net of partner share)']);
      expect(rows[i]).toMatchObject({ editable: true, format: 'currency', metric_keys: [metric_key] });
      expect(rows[i + 1].cells.find(c => c.period === '2027-02')).toMatchObject({ value: ytd, editable: false });
      expect(normalizeTargetUpdates([{ metric_key, period: '2027-03', value: 5 }], scenario)).toHaveLength(1);
    }
  });
});
describe('plan scenarios', () => {
  const rev = 'plan:financials:finserv:revenue';
  const cfo = 'plan:financials:finserv:cashflow-from-ops';
  const perHead = 'plan:financials:finserv:ttm-revenue-per-head';
  const saved = [
    { metric_key: rev, period_month: '2027-01', target_value: 100, scenario: 'operating' },
    { metric_key: rev, period_month: '2027-02', target_value: 50, scenario: 'operating' },
    { metric_key: rev, period_month: '2027-01', target_value: 900, scenario: 'reach' },
    { metric_key: cfo, period_month: '2027-01', target_value: 10, scenario: 'operating' },
    { metric_key: cfo, period_month: '2027-02', target_value: 20, scenario: 'operating' },
    { metric_key: cfo, period_month: '2027-03', target_value: 7, scenario: 'reach' },
    { metric_key: perHead, period_month: '2027-01', target_value: 42, scenario: 'operating' },
    { metric_key: 'plan:consolidated-debt-pipeline:deals-signed', period_month: '2027-01', target_value: 3, scenario: 'operating' },
    { metric_key: 'plan:consolidated-debt-pipeline:deals-signed', period_month: '2027-01', target_value: 8, scenario: 'reach' },
  ];
  const cell = (plan: ReturnType<typeof buildMasterPlan>, tab: string, key: string, period: string) =>
    plan.tabs.find(t => t.key === tab)!.sections.flatMap(s => s.key === 'finserv' || tab !== 'financials' && tab !== 'entity-metrics' ? s.rows : []).find(r => r.key === key)!.cells.find(c => c.period === period)!.value;
  it('defaults to Operating and treats untagged rows as Operating', () => {
    const plan = buildMasterPlan(saved, [], 2027, 'both');
    expect(plan.scenario).toBe('operating');
    expect(plan.scenario_tabs).toEqual(['financials', 'sales-dashboard']);
    expect(cell(plan, 'financials', 'revenue', '2027-01')).toBe(100);
    expect(cell(plan, 'sales-dashboard', 'deals-signed', '2027-01')).toBe(3);
    expect(cell(buildMasterPlan([{ metric_key: rev, period_month: '2027-01', target_value: 5 }], [], 2027, 'monthly'), 'financials', 'revenue', '2027-01')).toBe(5);
  });
  it('shows only the requested scenario on Financials and Sales Dashboard, and blanks where it has nothing', () => {
    const op = buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach');
    expect(op.scenario).toBe('reach');
    expect(cell(op, 'financials', 'revenue', '2027-01')).toBe(900);
    expect(cell(op, 'financials', 'revenue', '2027-02')).toBeNull();
    expect(cell(op, 'sales-dashboard', 'deals-signed', '2027-01')).toBe(8);
    const reach = buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach');
    expect(cell(reach, 'financials', 'revenue', '2027-01')).toBe(900);
    expect(cell(reach, 'sales-dashboard', 'deals-signed', '2027-01')).toBe(8);
  });
  it('calculates TTM sums and quarterly Cashflow from Ops within one scenario only', () => {
    const cons = buildMasterPlan(saved, [], 2027, 'both');
    const op = buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach');
    expect(cell(cons, 'financials', 'ttm-sum-revenue', '2027-02')).toBe(150);
    expect(cell(op, 'financials', 'ttm-sum-revenue', '2027-02')).toBe(900);
    expect(cell(cons, 'financials', 'cashflow-from-ops', '2027-Q1')).toBe(30);
    expect(cell(op, 'financials', 'cashflow-from-ops', '2027-Q1')).toBe(7);
    expect(cell(buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach'), 'financials', 'cashflow-from-ops', '2027-Q2')).toBeNull();
  });
  it('keeps the other tabs on a single plan and Ending Cash Balance blank until entered in every scenario', () => {
    for (const sc of ['operating', 'reach'] as const) {
      const plan = buildMasterPlan(saved, [], 2027, 'both', undefined, sc);
      expect(cell(plan, 'entity-metrics', 'ttm-revenue-per-head', '2027-01')).toBe(42);
      expect(plan.tabs.map(t => [t.key, t.has_scenarios, t.scenario])).toEqual([['financials', true, sc], ['entity-metrics', false, 'operating'], ['headcount', false, 'operating'], ['sales-dashboard', true, sc], ['sales-bd-roi', false, 'operating'], ['brand-awareness', false, 'operating']]);
      const ecb = plan.tabs[0].sections[1].rows.find(r => r.key === 'ending-cash-balance')!;
      expect(ecb.editable).toBe(true);
      expect(ecb.cells.every(c => c.value === null)).toBe(true);
    }
  });
  it('accepts Reach writes only for Financials and Sales Dashboard rows', async () => {
    expect(normalizeTargetUpdates([target], 'reach').map(u => u.metric_key)).toEqual([rev]);
    expect(normalizeTargetUpdates([{ metric_key: 'plan:consolidated-debt-pipeline:deals-signed', period: '2027-01', value: 2 }], 'reach')).toHaveLength(1);
    expect(() => normalizeTargetUpdates([{ metric_key: perHead, period: '2027-01', value: 2 }], 'reach')).toThrow('single-plan tab');
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:sales-bd-roi:ttm-cost', period: '2027-01', value: 2 }], 'reach')).toThrow('single-plan tab');
    expect(normalizeTargetUpdates([{ metric_key: perHead, period: '2027-01', value: 2 }])).toHaveLength(1);
    expect(await targetTool.handler({ updates: [{ metric_key: perHead, period: '2027-01', value: 2 }], dry_run: true, confirm: false, cadence_changes: undefined, change_reason: undefined, scenario: 'reach' }, ctx)).toMatchObject({ isError: true });
    expect(rpc).not.toHaveBeenCalled();
    await targetTool.handler({ updates: [target], dry_run: true, confirm: false, cadence_changes: undefined, change_reason: undefined, scenario: 'reach' }, ctx);
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', expect.objectContaining({ p_scenario: 'reach', p_kind: 'targets' }));
  });
  it('defaults the scenario to Operating on both tools', () => {
    expect(readTool.inputSchema.scenario.parse(undefined)).toBe('operating');
    expect(targetTool.inputSchema.scenario.parse(undefined)).toBe('operating');
    expect(targetTool.inputSchema.scenario.safeParse('aggressive').success).toBe(false);
    expect(targetTool.inputSchema.scenario.safeParse('conservative').success).toBe(false);
    expect(readTool.inputSchema.scenario.safeParse('conservative').success).toBe(false);
  });
});

describe('calculated YTD rows', () => {
  const rev = 'plan:financials:debt:revenue'; const cfo = 'plan:financials:debt:cashflow-from-ops'; const ds = 'plan:consolidated-debt-pipeline:deals-signed';
  const t = (metric_key: string, period_month: string, target_value: number, scenario = 'operating') => ({ metric_key, period_month, target_value, scenario });
  const saved = [t(rev, '2027-01', 100), t(rev, '2027-02', 50), t(rev, '2027-03', 25), t(rev, '2027-05', 5), t(rev, '2028-01', 7), t(rev, '2027-01', 900, 'reach'), t(cfo, '2027-02', 20), t(ds, '2027-01', 3), t(ds, '2027-04', 2), t(ds, '2027-02', 9, 'reach')];
  const row = (plan: ReturnType<typeof buildMasterPlan>, tab: string, section: string, key: string) => plan.tabs.find(x => x.key === tab)!.sections.find(s => s.key === section)!.rows.find(r => r.key === key)!;
  const val = (plan: ReturnType<typeof buildMasterPlan>, tab: string, section: string, key: string, period: string) => row(plan, tab, section, key).cells.find(c => c.period === period)!.value;
  it('pairs each Financials YTD row directly before its TTM row, with YTD Cashflow from Ops last, in all four sections', () => {
    for (const s of masterPlanCatalog()[0].sections.filter(x => !['firm', 'debt-schedule'].includes(x.key))) {
      const calc = s.rows.filter(r => r.derived && !r.linked_source);
      expect(calc.map(r => r.label)).toEqual(['YTD Revenue', 'TTM Revenue', 'YTD Gross Margin', 'TTM Gross Margin', 'YTD Operating Expenses', 'TTM Operating Expenses', 'YTD Total Expenses', 'TTM Total Expenses', 'YTD Net Operating Income', 'TTM Net Operating Income', 'YTD Cashflow from Ops']);
      expect(s.rows.at(-1)!.key).toBe('ytd-sum-cashflow-from-ops');
      expect(s.rows.some(r => r.key === 'ttm-sum-cashflow-from-ops' || /ytd-sum-.*(pct|ending-cash)/.test(r.key))).toBe(false);
      const ytd = s.rows.find(r => r.key === 'ytd-sum-total-expenses')!;
      expect(ytd).toMatchObject({ editable: false, derived: true, metric_keys: [], source_metric_key: `plan:financials:${s.key}:total-firm-expenses` });
      expect(ytd.calculation).toMatch(/Year to date/);
    }
  });
  it('adds Sales Dashboard YTD rows directly after only the 13 Debt Advisory rows and New Clients', () => {
    const sales = masterPlanCatalog().find(x => x.key === 'sales-dashboard')!;
    const debt = sales.sections.find(s => s.key === 'consolidated-debt-pipeline')!.rows;
    const ytd = debt.filter(r => r.key.startsWith('ytd-sum-'));
    expect(ytd.map(r => r.label)).toEqual(['Deals on Board', 'Dollars on Board', 'Proposals Issued #', 'Dollars Proposed', 'Deals Signed', 'Dollars Signed', 'Terms Signed', 'Deals Closed', 'Dollars Funded', 'Retainer Revenue', 'Consulting / Milestone Revenue', 'Fee Revenue', 'Channel Revenue (net of partner share)'].map(l => `YTD ${l}`));
    for (const r of ytd) { const i = debt.indexOf(r); expect(`ytd-sum-${debt[i - 1].key}`).toBe(r.key); expect(r).toMatchObject({ editable: false, derived: true, source_metric_key: debt[i - 1].metric_key, format: debt[i - 1].format }); }
    const fin = sales.sections.find(s => s.key === 'finserv-financial-metrics')!.rows;
    expect(fin.map(r => r.key)).toEqual(['active-clients', 'new-clients', 'ytd-sum-new-clients', 'total-mrr', 'revenue-run-rate']);
  });
  it('sums January through the month or the quarter end, skips blanks, and resets each January', () => {
    const plan = buildMasterPlan(saved, [], undefined, 'both');
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2027-03')).toBe(175);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2027-04')).toBe(175);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2027-Q2')).toBe(180);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2027-12')).toBe(180);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2028-01')).toBe(7);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2028-Q1')).toBe(7);
    expect(val(plan, 'financials', 'debt', 'ytd-sum-revenue', '2026-12')).toBeNull();
    expect(val(plan, 'financials', 'debt', 'ytd-sum-cashflow-from-ops', '2027-01')).toBeNull();
    expect(val(plan, 'financials', 'debt', 'ytd-sum-cashflow-from-ops', '2027-Q1')).toBe(20);
    expect(val(plan, 'financials', 'tech', 'ytd-sum-revenue', '2027-12')).toBeNull();
    expect(val(plan, 'sales-dashboard', 'consolidated-debt-pipeline', 'ytd-sum-deals-signed', '2027-03')).toBe(3);
    expect(val(plan, 'sales-dashboard', 'consolidated-debt-pipeline', 'ytd-sum-deals-signed', '2027-Q2')).toBe(5);
    expect(row(plan, 'financials', 'debt', 'ytd-sum-revenue').cells[0]).toMatchObject({ editable: false, derived: true });
  });
  it('calculates within the requested scenario only', () => {
    const op = buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach');
    expect(val(op, 'financials', 'debt', 'ytd-sum-revenue', '2027-03')).toBe(900);
    expect(val(op, 'sales-dashboard', 'consolidated-debt-pipeline', 'ytd-sum-deals-signed', '2027-12')).toBe(9);
    const reach = buildMasterPlan(saved, [], 2027, 'both', undefined, 'reach');
    expect(val(reach, 'financials', 'debt', 'ytd-sum-revenue', '2027-12')).toBe(900);
    expect(val(reach, 'sales-dashboard', 'consolidated-debt-pipeline', 'ytd-sum-deals-signed', '2027-12')).toBe(9);
  });
  it('rejects writes to every ytd-sum-* key as a calculated row', () => {
    for (const metric_key of ['plan:financials:debt:ytd-sum-revenue', 'plan:financials:tech:ytd-sum-cashflow-from-ops', 'plan:consolidated-debt-pipeline:ytd-sum-deals-signed', 'plan:finserv-financial-metrics:ytd-sum-new-clients'])
      for (const scenario of ['operating', 'reach'] as const)
        expect(() => normalizeTargetUpdates([{ metric_key, period: '2027-01', value: 1 }], scenario)).toThrow(/calculated row/);
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:consolidated-debt-pipeline:ytd-sum-active-deals', period: '2027-01', value: 1 }])).toThrow(/Unknown/);
  });
});


describe('OPEX & Partner Comp (firm-level section, same in all scenarios)', () => {
  const key = (r: string) => `plan:financials:firm:${r}`;
  const core = key('opex-core'); const disc = key('opex-discretionary'); const debt = key('debt-service'); const comp = key('partner-comp');
  const t = (metric_key: string, period_month: string, target_value: number, scenario = 'operating') => ({ metric_key, period_month, target_value, scenario });
  // The stray Reach row for a shared key must never be shown: only the single stored (Operating) value counts.
  const saved = [t(core, '2027-01', 100), t(core, '2027-02', 50), t(core, '2027-03', 25), t(debt, '2027-04', 40), t(core, '2027-01', 900, 'reach'), t('plan:financials:consolidated:total-opex', '2027-01', 7000), t('plan:financials:consolidated:total-opex', '2027-01', 8000, 'reach')];
  type Sc = 'operating' | 'reach';
  const fin = (scenario: Sc = 'operating') => buildMasterPlan(saved, [], 2027, 'both', undefined, scenario).tabs.find(x => x.key === 'financials')!;
  const firm = (scenario: Sc) => fin(scenario).sections.find(s => s.key === 'firm')!;
  const cell = (scenario: Sc, k: string, period: string) => firm(scenario).rows.find(r => r.key === k)!.cells.find(c => c.period === period)!;

  it('follows Tech, with the four rows in order, which rows are shared, and no YTD or TTM rows', () => {
    const sections = masterPlanCatalog()[0].sections;
    expect(sections.map(s => s.label)).toEqual(['Consolidated / Parent', 'FinServ', 'Debt Services', 'Tech', 'OPEX & Partner Comp', 'Debt Schedule']);
    const last = sections.find(s => s.key === 'firm')!;
    expect(last).toMatchObject({ note: 'OPEX: Core, OPEX: Discretionary and Partner Comp are the same in all scenarios; Debt Service is by plan.' });
    expect(last.rows.map(r => r.shared_across_scenarios)).toEqual([true, true, false, true]);
    expect(last.rows.map(r => [r.label, r.metric_key])).toEqual([['OPEX: Core', core], ['OPEX: Discretionary', disc], ['Debt Service', debt], ['Partner Comp', comp]]);
    expect(last.rows.every(r => r.editable && !r.derived && r.format === 'currency' && r.quarterly_rule === 'sum-months')).toBe(true);
  });
  it('does not add the rows to any unit section or to KPIs & Metrics', () => {
    const [financials, kpis] = masterPlanCatalog();
    for (const s of financials.sections.filter(x => !['firm', 'debt-schedule'].includes(x.key))) expect(s.rows.some(r => /opex-core|opex-discretionary|debt-service|partner-comp/.test(r.key))).toBe(false);
    expect(kpis.sections.map(s => s.key)).toEqual(['consolidated', 'finserv', 'debt', 'tech']);
  });
  it('leaves every existing Financials row key and title unchanged', () => {
    for (const s of masterPlanCatalog()[0].sections.filter(x => !['firm', 'debt-schedule'].includes(x.key))) {
      expect(s.rows.slice(0, 9).map(r => r.key)).toEqual(['revenue', 'gross-margin', 'gross-margin-pct', 'total-opex', 'total-firm-expenses', 'net-operating-income', 'margin-pct', 'cashflow-from-ops', 'ending-cash-balance']); // the first nine keep their places
      expect(s.rows[3].label).toBe('Total Operating Expenses');
    }
  });
  it('months are entered, quarters are the sum of their months, and nothing rolls into other rows', () => {
    expect(cell('operating', 'opex-core', '2027-02')).toMatchObject({ value: 50, editable: true });
    expect(cell('operating', 'opex-core', '2027-Q1')).toMatchObject({ value: 175, editable: false, derived: true });
    expect(cell('operating', 'opex-core', '2027-Q2').value).toBeNull();
    expect(cell('operating', 'debt-service', '2027-Q2').value).toBe(40);
    const cons = fin().sections.find(s => s.key === 'consolidated')!;
    const at = (k: string, period: string) => cons.rows.find(r => r.key === k)!.cells.find(c => c.period === period)!.value;
    expect(at('total-opex', '2027-01')).toBe(7000);
    expect(at('total-firm-expenses', '2027-01')).toBeNull();
    expect(at('net-operating-income', '2027-01')).toBeNull();
    expect(at('cashflow-from-ops', '2027-Q1')).toBeNull();
    expect(at('ytd-sum-total-opex', '2027-03')).toBe(7000);
  });
  it('returns identical shared values whichever scenario is requested, while unit rows stay per scenario', () => {
    const values = (sc: Sc) => firm(sc).rows.map(r => r.cells.map(c => c.value));
    expect(values('reach')).toEqual(values('operating'));
    expect(cell('reach', 'opex-core', '2027-01').value).toBe(100);
    expect(cell('reach', 'opex-core', '2027-Q1').value).toBe(175);
    const opex = (sc: Sc) => fin(sc).sections.find(s => s.key === 'consolidated')!.rows.find(r => r.key === 'total-opex')!.cells.find(c => c.period === '2027-01')!.value;
    expect([opex('operating'), opex('reach')]).toEqual([7000, 8000]);
  });
  it('accepts monthly writes to all four keys under any scenario and refuses quarterly, calculated and misplaced keys', () => {
    for (const sc of ['operating', 'reach'] as const)
      expect(normalizeTargetUpdates([{ metric_key: debt, period: '2027-01', value: 5 }, { metric_key: disc, period: '2027-02', value: null }, { metric_key: core, period: '2027-03', value: 1 }, { metric_key: comp, period: '2027-04', value: 2 }], sc)).toEqual([
        { metric_key: `${debt}-override`, metric_label: 'Financials · OPEX & Partner Comp · Debt Service override', period: '2027-01', value: 5 },
        { metric_key: disc, metric_label: 'Financials · OPEX & Partner Comp · OPEX: Discretionary', period: '2027-02', value: null },
        { metric_key: core, metric_label: 'Financials · OPEX & Partner Comp · OPEX: Core', period: '2027-03', value: 1 },
        { metric_key: comp, metric_label: 'Financials · OPEX & Partner Comp · Partner Comp', period: '2027-04', value: 2 }]);
    expect(() => normalizeTargetUpdates([{ metric_key: debt, period: '2027-Q1', value: 5 }])).toThrow(/entered monthly/);
    expect(() => normalizeTargetUpdates([{ metric_key: 'plan:financials:finserv:ttm-revenue-per-head', period: '2027-01', value: 5 }], 'reach')).toThrow(/single-plan tab/);
    for (const bad of ['plan:financials:firm:ytd-sum-debt-service', 'plan:financials:firm:ttm-sum-opex-core', 'plan:financials:firm:revenue', 'plan:financials:consolidated:debt-service', 'plan:financials:debt:partner-comp'])
      expect(() => normalizeTargetUpdates([{ metric_key: bad, period: '2027-01', value: 1 }])).toThrow(/Unknown Master Plan metric/);
  });
});


describe('Master Plan Sales calls', () => {
  const key = 'plan:consolidated-debt-pipeline:sales-calls';
  const findRow = (scenario: 'operating' | 'reach', targets: Parameters<typeof buildMasterPlan>[0] = []) => buildMasterPlan(targets, [], 2027, 'both', 'sales-dashboard', scenario).tabs[0].sections.find(s => s.key === 'consolidated-debt-pipeline')!.rows.find(r => 'metric_key' in r && r.metric_key === key)!;
  it('appears directly above Deals on Board with no YTD or TTM companion', () => {
    const rows = masterPlanCatalog().find(t => t.key === 'sales-dashboard')!.sections.find(s => s.key === 'consolidated-debt-pipeline')!.rows;
    expect(rows.slice(0, 2).map(r => r.label)).toEqual(['Sales calls', 'Deals on Board']);
    expect(rows[0]).toMatchObject({ metric_key: key, metric_keys: [key], format: 'number', editable: true, quarterly_rule: 'sum-months' });
    expect(rows.filter(r => r.key.includes('sales-calls'))).toHaveLength(1);
    expect(rows[1].quarterly_rule).toBeUndefined(); // Preserve existing Deals on Board behaviour.
  });
  it('starts blank and makes only quarters read-only', () => {
    for (const scenario of ['operating', 'reach'] as const) {
      const row = findRow(scenario);
      expect(row.cells.find(c => c.period === '2027-01')).toMatchObject({ value: null, editable: true });
      expect(row.cells.find(c => c.period === '2027-Q1')).toMatchObject({ value: null, editable: false, derived: true });
    }
  });
  it('sums the three months inside each scenario and ignores stored quarter figures', () => {
    const targets = [2, 3, 4].flatMap((n, i) => (['operating', 'reach'] as const).map(scenario => ({ metric_key: key, period_month: `2027-0${i + 1}`, target_value: scenario === 'reach' ? n * 10 : n, scenario })));
    targets.push({ metric_key: key, period_month: '2027-Q1', target_value: 999, scenario: 'operating' });
    expect(findRow('operating', targets).cells.find(c => c.period === '2027-Q1')?.value).toBe(9);
    expect(findRow('reach', targets).cells.find(c => c.period === '2027-Q1')?.value).toBe(90);
  });
  it('allows monthly counts and explicit zero/null in both scenarios, rejects quarter and fractional writes', () => {
    for (const scenario of ['operating', 'reach'] as const) {
      for (const value of [8, 0, null]) expect(normalizeTargetUpdates([{ metric_key: key, period: '2027-01', value }], scenario)).toEqual([expect.objectContaining({ metric_key: key, value })]);
      expect(() => normalizeTargetUpdates([{ metric_key: key, period: '2027-Q1', value: 8 }], scenario)).toThrow('quarterly value is calculated');
      expect(() => normalizeTargetUpdates([{ metric_key: key, period: '2027-01', value: 1.5 }], scenario)).toThrow('whole number');
    }
  });
  it('sends the new key through the existing write tool with the requested scenario', async () => {
    await targetTool.handler({ updates: [{ metric_key: key, period: '2027-01', value: 8 }], scenario: 'reach', dry_run: true, confirm: false, cadence_changes: undefined, change_reason: undefined }, ctx);
    expect(rpc).toHaveBeenCalledWith('mcp_write_master_plan', expect.objectContaining({ p_scenario: 'reach', p_updates: [expect.objectContaining({ metric_key: key, value: 8 })] }));
  });
});
