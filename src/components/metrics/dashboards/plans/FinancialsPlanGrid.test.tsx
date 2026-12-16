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
});
