import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DrillDialog } from '../ReferralSourceMetricWidgets';
describe('meeting call-type drilldown', () => {
  it('shows reconciled counts, filters each category and preserves remove/restore targets', () => {
    const remove = vi.fn(), restore = vi.fn();
    render(<MemoryRouter><DrillDialog open onOpenChange={() => {}} title="Meetings with referral sources"
      rows={[{ id: 'bd', primary: 'Referral coffee', callType: 'bd' }, { id: 'lender', primary: 'Lender introduction', callType: 'lender_bd' }]}
      removedRows={[{ id: 'removed', primary: 'Removed lender call', callType: 'lender_bd' }]}
      onRemoveRow={remove} onRestoreRow={restore} /></MemoryRouter>);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByRole('heading', { name: 'Meetings with referral sources · 2 records' })).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Lender BD Calls · 1' }));
    expect(dialog.queryByText('Referral coffee')).not.toBeInTheDocument();
    expect(dialog.getByText('Lender introduction')).toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    expect(remove).toHaveBeenCalledWith('lender');
    fireEvent.click(dialog.getByRole('button', { name: 'Restore' }));
    expect(restore).toHaveBeenCalledWith('removed');
    fireEvent.click(dialog.getByRole('button', { name: 'BD Calls · 1' }));
    expect(dialog.getByText('Referral coffee')).toBeInTheDocument();
    expect(dialog.queryByText('Lender introduction')).not.toBeInTheDocument();
    expect(dialog.queryByText('Removed lender call')).not.toBeInTheDocument();
    fireEvent.click(dialog.getByRole('button', { name: 'All · 2' }));
    expect(dialog.getByText('Lender introduction')).toBeInTheDocument();
    expect(dialog.getByText('Referral coffee')).toBeInTheDocument();
  });
});
