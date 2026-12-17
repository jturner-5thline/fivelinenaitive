import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FinancialsPlanGrid } from './FinancialsPlanGrid';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'test-user' } }) }));
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: { id: 'test-company' } }) }));

/** Each scenario's read resolves only when the test releases it, so a slow one can finish last. */
const pending: Record<string, (rows: unknown[]) => void> = {};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      let scenario = ''; let from = 0;
      const q: Record<string, (...args: never[]) => unknown> = {
        select: () => q, like: () => q, gte: () => q, lte: () => q, order: () => q,
        eq: (col: string, v: string) => { if (col === 'scenario') scenario = v; return q; },
        // The grid asks for Conservative (shared rows) plus the scenario being viewed, which is listed last.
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
  it('never shows a slower Conservative read inside Operating', async () => {
    const view = (scenario: 'conservative' | 'operating') => <FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario={scenario} />;
    const { rerender } = render(view('conservative'));
    await waitFor(() => expect(pending.conservative).toBeDefined());
    rerender(view('operating'));
    await waitFor(() => expect(pending.operating).toBeDefined());
    // Operating answers first (blank), Conservative answers late.
    await act(async () => { pending.operating([]); });
    await act(async () => { pending.conservative([{ metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-01', target_value: 163038 }]); });
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Jan-27' })).toHaveValue('');
  });
  it('shows YTD rows as read-only cells that follow the source row and ignore typing and paste', async () => {
    delete pending.conservative;
    render(<FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario="conservative" />);
    await waitFor(() => expect(pending.conservative).toBeDefined());
    await act(async () => { pending.conservative([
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
  it('shows the one shared OPEX & Partner Comp value in every scenario and nothing else from Conservative', async () => {
    delete pending.operating;
    render(<FinancialsPlanGrid canEdit year={2027} mode="monthly" scenario="operating" />);
    await waitFor(() => expect(pending.operating).toBeDefined());
    await act(async () => { pending.operating([
      { metric_key: 'plan:financials:firm:debt-service', period_month: '2027-01', target_value: 4200, scenario: 'conservative' },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-01', target_value: 999, scenario: 'conservative' },
      { metric_key: 'plan:financials:consolidated:revenue', period_month: '2027-02', target_value: 55, scenario: 'operating' },
    ]); });
    expect(screen.getByText('Same in all scenarios.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Expand all' }));
    expect(screen.getByRole('textbox', { name: 'OPEX & Partner Comp Debt Service Jan-27' })).toHaveValue('$4,200');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Jan-27' })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: 'Consolidated / Parent Revenue Feb-27' })).toHaveValue('$55');
  });
});
