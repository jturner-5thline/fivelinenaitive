import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

const updateDeal = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));

vi.mock('sonner', () => ({ toast }));
vi.mock('@/contexts/PipelineContext', () => ({ usePipelineContext: () => ({ pipelines: [] }) }));
vi.mock('@/contexts/DealStagesContext', () => ({ useDealStages: () => ({ stages: [] }) }));
vi.mock('@/contexts/DealsContext', () => ({ useDealsContext: () => ({ updateDeal }) }));
// Replace the Radix select with a plain button that picks a fixed value.
vi.mock('@/components/ui/select', () => ({
  Select: ({ onValueChange, children }: { onValueChange?: (v: string) => void; children?: ReactNode }) => (
    <div>
      <button onClick={() => onValueChange?.('picked')}>pick</button>
      {children}
    </div>
  ),
  SelectContent: () => null,
  SelectItem: () => null,
  SelectTrigger: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
  SelectValue: ({ placeholder }: { placeholder?: string }) => <span>{placeholder}</span>,
}));

import { DealsBulkActionBar } from './DealsBulkActionBar';

beforeEach(() => { vi.clearAllMocks(); });

function renderBar(onComplete = vi.fn(), onClear = vi.fn()) {
  render(<DealsBulkActionBar selectedDealIds={new Set(['a', 'b', 'c'])} onClearSelection={onClear} onComplete={onComplete} />);
  return { onComplete, onClear };
}

describe('DealsBulkActionBar', () => {
  it('labels the clear button', () => {
    const { onClear } = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('reports "Updated N of M deals" when some updates fail, and still tries every deal', async () => {
    updateDeal.mockImplementation((id: string) => (id === 'b' ? Promise.reject(new Error('no')) : Promise.resolve()));
    renderBar();
    fireEvent.click(screen.getAllByRole('button', { name: 'pick' })[0]);
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(updateDeal).toHaveBeenCalledTimes(3);
    expect(toast.warning.mock.calls[0][0]).toBe('Updated 2 of 3 deals');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('counts a refused update (resolved false) as not updated', async () => {
    updateDeal.mockImplementation((id: string) => Promise.resolve(id !== 'b'));
    renderBar();
    fireEvent.click(screen.getAllByRole('button', { name: 'pick' })[0]);
    await waitFor(() => expect(toast.warning).toHaveBeenCalled());
    expect(toast.warning.mock.calls[0][0]).toBe('Updated 2 of 3 deals');
  });

  it('reports success only when every deal updated', async () => {
    updateDeal.mockResolvedValue(undefined);
    const { onComplete } = renderBar();
    fireEvent.click(screen.getAllByRole('button', { name: 'pick' })[0]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Updated status for 3 deals'));
    expect(onComplete).toHaveBeenCalled();
  });
});
