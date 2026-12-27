import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TransferFormDialog } from '../TransferFormDialog';
import { AccountBreakdownSection } from '../AccountBreakdownSection';
import { CashFlowDrilldownModal } from '../CashFlowDrilldownModal';
import { buildAccountBreakdown, type AccountTransfer, type BankAccountRecord } from '../accountBreakdown';
import type { ScheduledCashFlow } from '../scheduledCashFlows';

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const banks: BankAccountRecord[] = [
  { realm_id: '193514877331929', qb_id: '60', name: 'Chase Checking #2681', current_balance: 500, synced_at: null },
  { realm_id: '123146077561874', qb_id: '89', name: 'Chase Checking #8630', current_balance: 100, synced_at: null },
];
const weekly: AccountTransfer = {
  id: 't1', company_id: 'co', from_account: '5LCA 2681', to_account: 'Operating Acc. 8630', amount: 50,
  frequency_type: 'weekly', frequency_config: { day_of_week: 3 }, start_date: '2026-12-30', end_date: null, notes: null,
};
const handlers = () => ({
  onClose: vi.fn(),
  onCreate: vi.fn().mockResolvedValue(true),
  onUpdate: vi.fn().mockResolvedValue(true),
  onDelete: vi.fn().mockResolvedValue(true),
});
const shared = { bankAccounts: banks, bankError: null, items: [], todayISO: '2026-12-27' };

describe('transfer form', () => {
  it('saves one record, warns below zero without blocking, and states it moves no money', async () => {
    const h = handlers();
    render(
      <TransferFormDialog
        {...shared} {...h} transfers={[]}
        request={{ initial: { from_account: '5LCA 2681', to_account: 'Operating Acc. 8630', date: '2027-01-08' } }}
      />,
    );
    expect(screen.getByText('Planning entry only. It moves no real money.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '800' } });
    expect(screen.getByRole('alert')).toHaveTextContent('5LCA 2681 below zero');
    expect(screen.getByTestId('transfer-preview')).toHaveTextContent('$500.00 → -$300.00');
    expect(screen.getByTestId('transfer-preview')).toHaveTextContent('$100.00 → $900.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save transfer' }));
    await waitFor(() => expect(h.onClose).toHaveBeenCalled());
    expect(h.onCreate).toHaveBeenCalledTimes(1);
    expect(h.onCreate.mock.calls[0][0]).toMatchObject({
      from_account: '5LCA 2681', to_account: 'Operating Acc. 8630', amount: 800,
      frequency_type: 'one_time', frequency_config: { one_time_date: '2027-01-08' },
    });
  });

  it('swaps From and To', async () => {
    const h = handlers();
    render(
      <TransferFormDialog
        {...shared} {...h} transfers={[]}
        request={{ initial: { from_account: '5LCA 2681', to_account: 'Operating Acc. 8630', date: '2027-01-08' } }}
      />,
    );
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Swap' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save transfer' }));
    await waitFor(() => expect(h.onCreate).toHaveBeenCalled());
    expect(h.onCreate.mock.calls[0][0]).toMatchObject({ from_account: 'Operating Acc. 8630', to_account: '5LCA 2681' });
  });

  it('changes one occurrence of a recurring transfer and leaves the series amount', async () => {
    const h = handlers();
    render(<TransferFormDialog {...shared} {...h} transfers={[weekly]} request={{ transfer: weekly, occurrenceDate: '2027-01-06' }} />);
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '75' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save transfer' }));
    await waitFor(() => expect(h.onUpdate).toHaveBeenCalled());
    const [, draft, kind] = h.onUpdate.mock.calls[0];
    expect(kind).toBe('occurrence');
    expect(draft.amount).toBe(50);
    expect(draft.frequency_config.amount_overrides).toEqual({ '2027-01-06': 75 });
  });

  it('deletes one occurrence or the whole series', async () => {
    const h = handlers();
    const { unmount } = render(
      <TransferFormDialog {...shared} {...h} transfers={[weekly]} request={{ transfer: weekly, occurrenceDate: '2027-01-06', confirmDelete: true }} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete only this occurrence' }));
    await waitFor(() => expect(h.onUpdate).toHaveBeenCalled());
    expect(h.onUpdate.mock.calls[0][1].frequency_config.excluded_dates).toEqual(['2027-01-06']);
    expect(h.onDelete).not.toHaveBeenCalled();
    unmount();
    render(<TransferFormDialog {...shared} {...h} transfers={[weekly]} request={{ transfer: weekly, confirmDelete: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete whole series' }));
    await waitFor(() => expect(h.onDelete).toHaveBeenCalledWith(weekly));
  });
});

describe('By bank account table', () => {
  beforeEach(() => window.localStorage.clear());
  const breakdown = buildAccountBreakdown({
    bankAccounts: banks, items: [], transfers: [], todayISO: '2026-12-27',
    weeks: [{ weekKey: '2026-12-26', weekEnding: '2027-01-01' }],
  });
  const props = { breakdown, weekNumbers: {}, transfersError: null, isLoading: false, onTransfer: vi.fn(), onOpenWeek: vi.fn() };

  it('shows "Not in QuickBooks" rather than $0, opens a week and remembers being collapsed', () => {
    const first = render(<AccountBreakdownSection {...props} error={null} />);
    const missing = screen.getByText('5LT 3965').closest('tr')!;
    expect(within(missing).getByText('Not in QuickBooks')).toBeInTheDocument();
    expect(missing).not.toHaveTextContent('$0');
    fireEvent.click(screen.getByRole('button', { name: /^5LCA 2681, week ending/ }));
    expect(props.onOpenWeek).toHaveBeenCalledWith(expect.objectContaining({ account: '5LCA 2681' }), 0);
    fireEvent.click(screen.getByRole('button', { name: 'By bank account' }));
    first.unmount();
    render(<AccountBreakdownSection {...props} error={null} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps a QuickBooks read failure inside the section', () => {
    render(<AccountBreakdownSection {...props} error="QuickBooks bank accounts could not be read." />);
    expect(screen.getByRole('alert')).toHaveTextContent('could not be read');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('changing an entry\'s account in the cell detail', () => {
  it('saves the account without rewriting a recurring series amount', async () => {
    const entry: ScheduledCashFlow = {
      id: 'e1', company_id: 'co', account: 'Operating Acc. 8630', category: 'Software', amount: 100,
      frequency_type: 'weekly', frequency_config: { day_of_week: 2, amount_overrides: { '2027-01-05': 900 } },
      flow_type: 'cash_out', start_date: '2026-12-01', end_date: null, notes: 'Tools',
    };
    const onUpdateEntry = vi.fn().mockResolvedValue(true);
    render(
      <MemoryRouter>
        <CashFlowDrilldownModal
          open
          onClose={vi.fn()}
          context={{ rowKey: 'Software & Technology', rowLabel: 'Software', weekKey: '2027-01-02', weekEnding: '2027-01-08', cellValue: 900 }}
          items={[entry]}
          onUpdateEntry={onUpdateEntry}
        />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByTitle('Edit entry'));
    expect(screen.getByText('Applies to the whole series')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Account'), { target: { value: 'M&T Acc.' } });
    fireEvent.click(screen.getByTitle('Save'));
    await waitFor(() => expect(onUpdateEntry).toHaveBeenCalled());
    const patch = onUpdateEntry.mock.calls[0][1];
    expect(patch.account).toBe('M&T Acc.');
    expect(patch).not.toHaveProperty('amount');
  });
});
