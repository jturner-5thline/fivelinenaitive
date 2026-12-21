import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MasterPlanDialog } from './MasterPlanDialog';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'test-user' } }) }));
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: { id: 'test-company' } }) }));
vi.mock('./FinancialsPlanGrid', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    FinancialsPlanGrid: forwardRef(function FinancialsStub(props: { scenario?: string }, ref) {
      useImperativeHandle(ref, () => ({ isDirty: () => false, save: async () => true }));
      return <input aria-label="Financial plan value" data-scenario={props.scenario} />;
    }),
  };
});
vi.mock('@/components/insights/HeadcountGrid', () => ({ HeadcountGrid: () => null }));
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: () => {
      const query = {
        select: () => query,
        in: () => query,
        eq: () => query,
        is: () => query,
        order: () => query,
        range: async () => ({ data: [], error: null }),
      };
      return query;
    },
    channel: () => {
      const channel = { on: () => channel, subscribe: () => channel };
      return channel;
    },
    removeChannel: vi.fn(),
  },
}));

afterEach(cleanup);

describe('Master Plan opening tab', () => {
  it('opens Financials and restores it after closing from another tab', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const onOpenChange = vi.fn();
    const view = (open: boolean) => (
      <QueryClientProvider client={client}>
        <MasterPlanDialog open={open} onOpenChange={onOpenChange} />
      </QueryClientProvider>
    );
    const { rerender } = render(view(true));
    expect(screen.getByRole('textbox', { name: 'Financial plan value' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^Sales Dashboard/ }), { button: 0, ctrlKey: false });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Financial plan value' })).toBeNull());
    rerender(view(false));
    rerender(view(true));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Financial plan value' })).toBeInTheDocument());
  });
  it('gives Financials and Sales Dashboard their own scenario toggle, both starting on Operating', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><MasterPlanDialog open onOpenChange={vi.fn()} /></QueryClientProvider>);
    const checked = (group: string) => screen.getByRole('radiogroup', { name: group }).querySelector('[aria-checked="true"]')?.textContent;
    expect(checked('Financials plan scenario')).toBe('Operating');
    expect(screen.queryByRole('radio', { name: /^Conservative$/ })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('textbox', { name: 'Financial plan value' })).toHaveAttribute('data-scenario', 'operating');
    fireEvent.click(screen.getByRole('radio', { name: 'Reach' }));
    expect(screen.getByRole('textbox', { name: 'Financial plan value' })).toHaveAttribute('data-scenario', 'reach');
    // The tab headers name the plan being edited, and Sales Dashboard is untouched by the Financials switch.
    expect(screen.getByRole('tab', { name: /^Financials/ })).toHaveTextContent('Reach');
    expect(screen.getByRole('tab', { name: /^Sales Dashboard/ })).toHaveTextContent('Operating');
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^Sales Dashboard/ }), { button: 0, ctrlKey: false });
    await waitFor(() => expect(checked('Sales Dashboard plan scenario')).toBe('Operating'));
    fireEvent.click(screen.getByRole('radio', { name: 'Reach' }));
    await waitFor(() => expect(checked('Sales Dashboard plan scenario')).toBe('Reach'));
    fireEvent.mouseDown(screen.getByRole('tab', { name: /^Financials/ }), { button: 0, ctrlKey: false });
    await waitFor(() => expect(checked('Financials plan scenario')).toBe('Reach'));
    // Tabs without scenarios show no toggle.
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'KPIs & Metrics' }), { button: 0, ctrlKey: false });
    await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull());
  });
});


it('Sales calls monthly cells are editable and quarter cells are read-only without adding YTD', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MasterPlanDialog open onOpenChange={vi.fn()} /></QueryClientProvider>);
  await screen.findByRole('textbox', { name: 'Financial plan value' });
  fireEvent.mouseDown(screen.getByRole('tab', { name: /^Sales Dashboard/ }), { button: 0, ctrlKey: false });
  fireEvent.click(await screen.findByRole('button', { name: /^Debt Advisory/ }));
  const monthly = await screen.findByRole('textbox', { name: 'Debt Advisory Sales calls Jan-27' });
  expect(monthly).not.toHaveAttribute('readonly');
  expect(monthly).toHaveValue('');
  expect(screen.queryByText('YTD Sales calls')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Quarterly' }));
  const quarter = await screen.findByRole('textbox', { name: 'Debt Advisory Sales calls Q1 2027' });
  expect(quarter).toHaveAttribute('readonly');
  expect(quarter).toHaveValue('');
  fireEvent.keyDown(quarter, { key: 'Delete' });
  expect(quarter).toHaveValue('');
});
