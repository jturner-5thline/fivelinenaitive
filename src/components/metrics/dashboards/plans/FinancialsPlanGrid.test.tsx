import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FinancialsPlanGrid, type FinancialsPlanGridHandle } from './FinancialsPlanGrid';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'test-user' } }) }));
const workspace = { id: 'test-company' };
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: workspace }) }));

const writes: { op: 'upsert' | 'delete'; rows?: Record<string, unknown>[]; filters?: Record<string, string> }[] = [];
/** Each scenario's read resolves only when the test releases it, so a slow one can finish last. */
const pending: Record<string, (rows: unknown[]) => void> = {};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      let scenario = ''; let from = 0;
      const q: Record<string, (...args: never[]) => unknown> = {
        select: () => q, like: () => q, gte: () => q, lte: () => q, order: () => q,
        eq: (col: string, v: string) => { if (col === 'scenario') scenario = v; return q; },
        upsert: (rows: never) => { writes.push({ op: 'upsert', rows }); return Promise.resolve({ error: null }) as never; },
        delete: () => {
          const filters: Record<string, string> = {};
          const d = { eq: (col: string, v: string) => { filters[col] = v; if (col === 'scenario') { writes.push({ op: 'delete', filters }); return Promise.resolve({ error: null }); } return d; } };
          return d;
        },
        // The grid asks for Operating (shared rows) plus the scenario being viewed, which is listed last.
        in: (col: string, v: string[]) => { if (col === 'scenario') scenario = v[v.length - 1]; return q; },
        range: (f: number) => { from = f; return new Promise((resolve) => {
          if (from > 0) return resolve({ data: [], error: null });
          pending[scenario] = (rows) => resolve({ data: rows, error: null });
        }); },
      };
      return q;
    },
  },
}));
afterEach(cleanup);

describe('Financials grid scenarios', () => {
  it('never shows a slower Operating read inside Reach', async () => {
    const view = (scenario: 'operating' | 'reach') => <FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario={scenario} />;
    const { rerender } = render(view('operating'));
    await waitFor(() => expect(pending.operating).toBeDefined());
    rerender(view('reach'));
    await waitFor(() => expect(pending.reach).toBeDefined());
    // Reach answers first (blank), Operating answers late.
    await act(async () => { pending.reach([]); });
    await act(async () => { pending.operating([{ metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-01', target_value: 163038 }]); });
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Jan-27' })).toHaveValue('');
  });
  it('shows YTD rows as read-only cells that follow the source row and ignore typing and paste', async () => {
    delete pending.operating;
    render(<FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario="operating" />);
    await waitFor(() => expect(pending.operating).toBeDefined());
    await act(async () => { pending.operating([
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-01', target_value: 100 },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-03', target_value: 25 },
    ]); });
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    const ytd = screen.getByRole('textbox', { name: 'Consolidated / Parent YTD Revenue Mar-27' });
    expect(ytd).toHaveValue('$125');
    expect(ytd).toHaveAttribute('readonly');
    expect(ytd).toHaveAttribute('title', 'Calculated: sum of year-to-date months');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent YTD Cashflow from Ops Mar-27' })).toHaveValue('—');
    fireEvent.change(ytd, { target: { value: '999' } });
    fireEvent.paste(ytd, { clipboardData: { getData: () => '1\t2\n3\t4' } });
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent YTD Revenue Mar-27' })).toHaveValue('$125');
    // Typing in the source row moves the YTD; pasting a block over calculated rows leaves them calculated.
    fireEvent.change(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Feb-27' }), { target: { value: '10' } });
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent YTD Revenue Mar-27' })).toHaveValue('$135');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent YTD Revenue Jan-27' })).toHaveValue('$100');
  });
  it('shows the one shared OPEX & Partner Comp value in every scenario and nothing else from Operating', async () => {
    delete pending.reach;
    render(<FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario="reach" />);
    await waitFor(() => expect(pending.reach).toBeDefined());
    await act(async () => { pending.reach([
      { metric_key: 'plan:financials:firm:debt-service', period_month: '2027-01', target_value: 4200, scenario: 'operating' },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-01', target_value: 999, scenario: 'operating' },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-02', target_value: 55, scenario: 'reach' },
    ]); });
    expect(screen.getByText('Same in all scenarios.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('textbox', { name: 'OPEX & Partner Comp Debt Service Jan-27' })).toHaveValue('$4,200');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Jan-27' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Feb-27' })).toHaveValue('$55');
  });
});

describe('Financials grid Debt Schedule (5th Line)', () => {
  const SERVICE = 'plan:financials:firm:debt-service';
  const OVERRIDE = 'plan:financials:firm:debt-service-override';
  const debt = (row: string) => `plan:financials:debt-schedule:${row}`;
  const t = (metric_key: string, period_month: string, target_value: number, scenario = 'operating') => ({ metric_key, period_month, target_value, scenario });
  const rows = [
    t(SERVICE, '2027-01', 4200), t(SERVICE, '2027-02', 4200),
    t(debt('amex-loc-payments'), '2027-02', 500), t(debt('credit-cards-expense-payments'), '2027-02', 40), t(debt('credit-cards-additional-payments'), '2027-02', 60),
    t(debt('amex-loc-payments'), '2027-01', 999, 'reach'),
  ];
  beforeEach(() => { workspace.id = '44556c46-9127-4b12-b14e-d6fee784afcf'; writes.length = 0; delete pending.operating; delete pending.reach; });
  afterEach(() => { workspace.id = 'test-company'; });

  async function open(scenario: 'operating' | 'reach' = 'operating', mode: 'monthly' | 'quarterly' = 'monthly') {
    const grid = createRef<FinancialsPlanGridHandle>();
    render(<FinancialsPlanGrid ref={grid} canEdit year={2027} mode={mode} scenario={scenario} />);
    await waitFor(() => expect(pending[scenario]).toBeDefined());
    await act(async () => { pending[scenario](rows); });
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    return grid;
  }
  const box = (name: string) => screen.getByRole('textbox', { name });
  const service = (month: string) => box(`OPEX & Partner Comp Debt Service ${month}`);
  const save = async (grid: React.RefObject<FinancialsPlanGridHandle>) => {
    let done: Promise<boolean>;
    await act(async () => { done = grid.current!.save(); await Promise.resolve(); });
    await act(async () => { pending.operating?.(rows); pending.reach?.(rows); await done; });
  };

  it('sits below OPEX & Partner Comp, with read-only totals and calculated Debt Service', async () => {
    await open();
    const headers = screen.getAllByRole('button', { expanded: true }).map((b) => b.textContent);
    expect(headers.indexOf('Debt Schedule')).toBeGreaterThan(headers.indexOf('OPEX & Partner Comp'));
    expect(box('Debt Schedule Credit Cards Total Payments Feb-27')).toHaveValue('$100');
    expect(box('Debt Schedule Credit Cards Total Payments Feb-27')).toHaveAttribute('readonly');
    expect(box('Debt Schedule Total Debt Payments Feb-27')).toHaveValue('$600');
    expect(box('Debt Schedule Total Debt Balance Feb-27')).toHaveValue('—');
    expect(service('Jan-27')).toHaveValue('$4,200');
    expect(service('Feb-27')).toHaveValue('$560');
    expect(service('Feb-27')).toHaveAttribute('title', expect.stringContaining('Calculated: $560'));
    expect(screen.getAllByText('Same in all scenarios.')).toHaveLength(3);
    expect(screen.queryByText('Manual')).not.toBeInTheDocument();
  });
  it('shows nothing from Operating in Reach', async () => {
    await open('reach');
    expect(box('Debt Schedule AMEX LOC Payments Feb-27')).toHaveValue('');
    expect(box('Debt Schedule AMEX LOC Payments Jan-27')).toHaveValue('$999');
    expect(service('Jan-27')).toHaveValue('$999');
    expect(service('Feb-27')).toHaveValue('$4,200'); // the saved shared value
  });
  it('takes a typed override (0 included), marks it, and resets to calculated', async () => {
    await open();
    fireEvent.focus(service('Feb-27'));
    fireEvent.change(service('Feb-27'), { target: { value: '0' } });
    fireEvent.blur(service('Feb-27'));
    expect(service('Feb-27')).toHaveValue('$0');
    expect(service('Feb-27')).toHaveAttribute('title', 'Manual override. Calculated: $560');
    expect(screen.getByText('Manual')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset OPEX & Partner Comp Debt Service Feb-27 to calculated' }));
    expect(service('Feb-27')).toHaveValue('$560');
    expect(screen.queryByText('Manual')).not.toBeInTheDocument();
    // Going back into a reset cell shows the figure, not a blank.
    fireEvent.focus(service('Feb-27'));
    expect(service('Feb-27')).toHaveValue('560');
  });
  it('saves the override for the viewed plan and never rewrites the saved value', async () => {
    const grid = await open('reach');
    fireEvent.change(service('Feb-27'), { target: { value: '75' } });
    fireEvent.change(box('Debt Schedule Headway Balance Mar-27'), { target: { value: '1000' } });
    await save(grid);
    expect(writes).toHaveLength(1);
    expect(writes[0].rows!.map((r) => [r.metric_key, r.period_month, r.target_value, r.scenario, r.metric_label])).toEqual([
      [OVERRIDE, '2027-02', 75, 'reach', 'Financials · OPEX & Partner Comp · Debt Service override'],
      [debt('headway-balance'), '2027-03', 1000, 'reach', 'Financials · Debt Schedule · Headway Balance'],
    ]);
  });
  it('removes only the override when an overridden cell is cleared', async () => {
    rows.push(t(OVERRIDE, '2027-02', 12));
    try {
      const grid = await open();
      expect(service('Feb-27')).toHaveValue('$12');
      fireEvent.change(service('Feb-27'), { target: { value: '' } });
      expect(service('Feb-27')).toHaveValue('$560');
      await save(grid);
      expect(writes).toEqual([{ op: 'delete', filters: { company_id: workspace.id, metric_key: OVERRIDE, period_month: '2027-02', scenario: 'operating' } }]);
    } finally { rows.pop(); }
  });
  it('refuses negative figures', async () => {
    const grid = await open();
    fireEvent.change(box('Debt Schedule AMEX LOC Payments Mar-27'), { target: { value: '-5' } });
    expect(box('Debt Schedule AMEX LOC Payments Mar-27')).toHaveAttribute('title', 'Enter zero or a positive number');
    let saved = true;
    await act(async () => { saved = await grid.current!.save(); });
    expect(saved).toBe(false);
    expect(writes).toEqual([]);
  });
  it('makes quarters read-only: Debt Service sums the displayed months', async () => {
    await open('operating', 'quarterly');
    expect(service('Q1 2027')).toHaveValue('$4,760'); // Jan saved 4,200 + Feb calculated 560
    expect(service('Q1 2027')).toHaveAttribute('readonly');
    expect(box('Debt Schedule AMEX LOC Payments Q1 2027')).toHaveValue('$500');
    expect(box('Debt Schedule AMEX LOC Payments Q1 2027')).toHaveAttribute('readonly');
  });
  it('is not shown to other workspaces', async () => {
    workspace.id = 'test-company';
    await open();
    expect(screen.queryByRole('button', { name: 'Debt Schedule' })).not.toBeInTheDocument();
    expect(service('Feb-27')).toHaveValue('$4,200');
  });
});
