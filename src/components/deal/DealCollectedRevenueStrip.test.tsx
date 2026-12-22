import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ access: true, fees: { retainerEnabled: true, milestoneEnabled: true }, row: null as unknown, pending: 0, from: vi.fn() }));
vi.mock('@/hooks/useFeatureFlags', () => ({ useFeatureAccess: () => ({ hasAccess: state.access }) }));
vi.mock('@/hooks/useCompanyFeesVisibility', () => ({ useCompanyFeesVisibility: () => state.fees }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      state.from(table);
      const result = table === 'deal_collected_revenue_v' ? { data: state.row, error: null } : { count: state.pending, error: null };
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => result, then: (r: (v: unknown) => unknown) => Promise.resolve(result).then(r) };
      return chain;
    },
  },
}));
import { DealCollectedRevenueStrip } from './DealCollectedRevenueStrip';

const TNT = { invoice_count: 1, invoiced: 30000, collected: 13000, written_off_or_credited: 7500, outstanding: 9500, overdue: 9500 };
const renderStrip = (props: Partial<React.ComponentProps<typeof DealCollectedRevenueStrip>> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><DealCollectedRevenueStrip dealId="d1" totalFee={50000} feeTbd={false} totalHours={100} {...props} /></MemoryRouter>
    </QueryClientProvider>,
  );

beforeEach(() => { state.access = true; state.fees = { retainerEnabled: true, milestoneEnabled: true }; state.row = null; state.pending = 0; state.from.mockClear(); });

describe('DealCollectedRevenueStrip', () => {
  it('renders nothing and reads nothing when the flag is off', () => {
    state.access = false;
    const { container } = renderStrip();
    expect(container).toBeEmptyDOMElement();
    expect(state.from).not.toHaveBeenCalled();
  });

  it('shows both rates and the collection line for a deal with confirmed invoices', async () => {
    state.row = TNT;
    renderStrip();
    expect(screen.getByTestId('strip-revenue-per-hour')).toHaveTextContent('$500');
    expect(await screen.findByText('$130')).toBeInTheDocument();
    expect(screen.getByText(/26% of fee collected · \$9,500 outstanding \(\$9,500 overdue\) · \$20,000 not yet invoiced/)).toBeInTheDocument();
    expect(screen.queryByText(/invoiced exceeds fee/)).not.toBeInTheDocument();
  });

  it('shows a dash and the awaiting-confirmation link when nothing is confirmed yet', async () => {
    state.pending = 2;
    renderStrip();
    const link = await screen.findByRole('link', { name: '2 invoices awaiting link confirmation' });
    expect(link).toHaveAttribute('href', '/insights?dashboard=sales-bd-page&bd_view=invoices');
    expect(screen.getByTestId('strip-collected-per-hour')).toHaveTextContent('-');
    expect(screen.queryByText(/of fee collected/)).not.toBeInTheDocument();
  });

  it('keeps Revenue / Hour as a dash for a TBD fee or no hours, and notes invoices above the fee', async () => {
    state.row = TNT;
    renderStrip({ totalFee: 20000 });
    expect(await screen.findByText(/invoiced exceeds fee/)).toBeInTheDocument();
    renderStrip({ feeTbd: true, totalFee: 0 });
    expect(screen.getAllByTestId('strip-revenue-per-hour')[1]).toHaveTextContent('-');
  });

  it('hides the collected tile and skips the reads when fees are hidden', () => {
    state.fees = { retainerEnabled: false, milestoneEnabled: false };
    renderStrip();
    expect(screen.getByText('Revenue / Hour')).toBeInTheDocument();
    expect(screen.queryByText('Collected / Hour')).not.toBeInTheDocument();
    expect(state.from).not.toHaveBeenCalled();
  });

  it.each([
    ['TBD fee with hours', { feeTbd: true, totalHours: 100 }],
    ['TBD zero fee with hours', { feeTbd: true, totalFee: 0, totalHours: 100 }],
    ['zero hours with a fee', { totalHours: 0 }],
    ['zero hours with a known zero fee', { totalFee: 0, totalHours: 0 }],
  ])('shows matching hyphens for %s even after cash loads', async (_name, props) => {
    state.row = TNT;
    state.pending = 1;
    renderStrip(props);
    await screen.findByRole('link', { name: '1 invoice awaiting link confirmation' });
    expect(screen.getByTestId('strip-revenue-per-hour').textContent).toBe('-');
    expect(screen.getByTestId('strip-collected-per-hour').textContent).toBe('-');
  });

  it.each([13000, 0])('keeps a known zero fee valid and displays actual cash %s with hours', async (collected) => {
    state.row = { ...TNT, collected };
    state.pending = 1;
    renderStrip({ totalFee: 0, feeTbd: false, totalHours: 100 });
    await screen.findByRole('link', { name: '1 invoice awaiting link confirmation' });
    expect(screen.getByTestId('strip-revenue-per-hour').textContent).toBe('$0');
    expect(screen.getByTestId('strip-collected-per-hour').textContent).toBe(`$${collected / 100}`);
  });
});
