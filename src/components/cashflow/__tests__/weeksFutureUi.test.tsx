import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WeeklyReportTab } from '../WeeklyReportTab';
import { buildFinanceWeeklyBalance } from '../financeWeeklyBalanceCore';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../cellComments/useCellComments', () => ({
  cellCommentKey: (line: string, week: string) => `${line}::${week}`,
  useCellComments: () => ({ comments: [], byCell: {}, addComment: vi.fn(), deleteComment: vi.fn() }),
}));
vi.mock('../WeeklyCharts', () => ({ WeeklyCharts: () => null }));
vi.mock('../WeeklySidebar', () => ({ CashInPanel: () => null, NotesPanel: () => null }));
vi.mock('../CashFlowDrilldownModal', () => ({ CashFlowDrilldownModal: () => null }));

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Weeks Future control', () => {
  it('renders the selected range and clamps edits at 12 while keeping Weeks Past', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const weeklyData = buildFinanceWeeklyBalance({ combinedScheduledItems: [], weeklyOverrides: {}, todayISO: '2026-12-28' }).weeklyWithScheduled;
    const noop = vi.fn();
    render(<WeeklyReportTab
      weeklyData={weeklyData} weeklyOverrides={{}} sidebarData={{ cash_in_next_8_weeks: [], notes: [] }} sidebarDbItems={[]}
      theme="dark" isAdmin={false} planSnapshots={[]} activePlanId={null} weeksPast={1}
      onActivePlanChange={noop} onSavePlan={noop} onExport={noop} onConfigureScheduled={noop}
      onSidebarEditItem={noop} onSidebarRemoveItem={noop} onSidebarAddItem={noop} onSidebarRemoveDbItem={noop}
      onNoteEdit={noop} onNoteRemove={noop} onNoteAdd={noop}
    />);
    const input = screen.getByRole('spinbutton', { name: 'Weeks Future' });
    expect(input).toHaveAttribute('max', '12');
    fireEvent.change(input, { target: { value: '8' } });
    expect(input).toHaveValue(8);
    expect(screen.getByText('Showing 10 of 117 weeks')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '20' } });
    expect(input).toHaveValue(12);
    expect(screen.getByText('Showing 14 of 117 weeks')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: '0' } });
    expect(screen.getByText('Showing 2 of 117 weeks')).toBeInTheDocument();
  });
});