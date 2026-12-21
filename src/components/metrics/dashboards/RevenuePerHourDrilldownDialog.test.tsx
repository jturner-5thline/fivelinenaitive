import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ access: true, from: vi.fn() }));
const month = (offset: number, day = '15') => {
  const d = new Date();
  const m = new Date(d.getFullYear(), d.getMonth() - offset, 1);
  return `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, '0')}-${day}`;
};
vi.mock('@/hooks/useFeatureFlags', () => ({ useFeatureAccess: () => ({ hasAccess: state.access }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      state.from(table);
      const data: Record<string, unknown[]> = {
        quickbooks_invoices: [{ total_amt: 30000, txn_date: month(2) }],
        weekly_time_entries: [{ hours: 100, deal_id: 'd1', week_start_date: month(1) }],
        deals: [{ id: 'd1', company: 'TNT', pipeline_id: 'b78ad452-b489-4c89-8a91-789347c05f79' }],
        invoice_cash_applications_v: [
          { paid_date: month(1), cash_amt: 13000, noncash_amt: 0 },
          { paid_date: month(0, '01'), cash_amt: 0, noncash_amt: 7500 },
          { paid_date: null, cash_amt: 500000, noncash_amt: 0 },
        ],
      };
      const result = { data: data[table] ?? [], error: null };
      const chain: Record<string, unknown> = { then: (r: (v: unknown) => unknown) => Promise.resolve(result).then(r) };
      for (const m of ['select', 'eq', 'gte', 'lte', 'in', 'order', 'range']) chain[m] = () => chain;
      return chain;
    },
  },
}));
import { RevenuePerHourDrilldownDialog } from './RevenuePerHourDrilldownDialog';

// Recharts measures its container; jsdom has no ResizeObserver.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

const renderDialog = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RevenuePerHourDrilldownDialog open onClose={() => {}} />
    </QueryClientProvider>,
  );
const readCash = () => state.from.mock.calls.some(([t]) => t === 'invoice_cash_applications_v');

beforeEach(() => { state.access = true; state.from.mockClear(); });

describe('RevenuePerHourDrilldownDialog collected basis', () => {
  it('flag off: no toggle, today\'s invoiced figures and no cash read', async () => {
    state.access = false;
    renderDialog();
    expect(await screen.findByText('TTM Revenue')).toBeInTheDocument();
    expect(screen.getAllByText('$300/hr').length).toBeGreaterThan(0);
    expect(screen.queryByRole('tab', { name: 'Collected' })).not.toBeInTheDocument();
    expect(readCash()).toBe(false);
  });

  it('flag on: opens on Invoiced with the same figures and reads cash only after Collected is chosen', async () => {
    renderDialog();
    expect(await screen.findByText('TTM Revenue')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Invoiced' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('TTM Revenue / Hour')).toBeInTheDocument();
    expect(screen.getByText('Implied revenue @ TTM rate')).toBeInTheDocument();
    expect(screen.queryByText('Cash basis')).not.toBeInTheDocument();
    expect(readCash()).toBe(false);

    fireEvent.click(screen.getByRole('tab', { name: 'Collected' }));
    expect(await screen.findByText('TTM Cash Collected')).toBeInTheDocument();
    expect(readCash()).toBe(true);
    expect(screen.getByText('TTM Collected / Hour')).toBeInTheDocument();
    // $13,000 cash ÷ 100 hrs; the undated row and the $7,500 write-off are not cash.
    expect(screen.getAllByText('$130/hr').length).toBeGreaterThan(0);
    expect(screen.getByTestId('collected-basis-note')).toHaveTextContent('Invoiced basis: $300/hr · collected = 43% of invoiced · written off in window: $7.5K');
    expect(screen.getByText('Cash basis')).toBeInTheDocument();
    expect(screen.getByText('Implied collected @ TTM rate')).toBeInTheDocument();
    expect(screen.getByText(/Numerator = TTM cash received on Debt Advisory invoices \(payment date\), excludes write-offs and credits/)).toBeInTheDocument();
  });
});
