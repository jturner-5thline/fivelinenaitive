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

afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Weeks Future control', () => {
  it('expands and collapses every group from a mixed state without changing summary figures', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T12:00:00Z'));
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    localStorage.setItem('cf:debtAdvisoryCollapsed', '1');
    const weeklyData = buildFinanceWeeklyBalance({ combinedScheduledItems: [], weeklyOverrides: {}, todayISO: '2026-12-28' }).weeklyWithScheduled;
    const noop = vi.fn();
    render(<WeeklyReportTab
      weeklyData={weeklyData} weeklyOverrides={{}} sidebarData={{ cash_in_next_8_weeks: [], notes: [] }} sidebarDbItems={[]}
      theme="dark" isAdmin={false} planSnapshots={[]} activePlanId={null} weeksPast={1}
      onActivePlanChange={noop} onSavePlan={noop} onExport={noop} onConfigureScheduled={noop}
      onSidebarEditItem={noop} onSidebarRemoveItem={noop} onSidebarAddItem={noop} onSidebarRemoveDbItem={noop}
      onNoteEdit={noop} onNoteRemove={noop} onNoteAdd={noop}
    />);
    const summary = () => ['BEGINNING CASH', 'NET CHANGE', 'ENDING CASH', '( + ) CASH RECEIPTS', '( – ) CASH DISBURSEMENTS']
      .map(label => screen.getByText(label, { exact: true }).closest('tr')?.textContent);
    const before = summary();
    expect(screen.queryByText('Retainers', { exact: true })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Expand All$/ }));
    for (const label of ['Retainers', 'FinServ Revenue', 'Payroll - Salaries', 'Operating Acc. 8630']) {
      expect(screen.getByText(label, { exact: true })).toBeInTheDocument();
    }
    expect(summary()).toEqual(before);
    fireEvent.click(screen.getByRole('button', { name: /^Collapse All$/ }));
    for (const label of ['Retainers', 'FinServ Revenue', 'Payroll - Salaries', 'Operating Acc. 8630']) {
      expect(screen.queryByText(label, { exact: true })).not.toBeInTheDocument();
    }
    expect(summary()).toEqual(before);
    expect(localStorage.getItem('cf:debtAdvisoryCollapsed')).toBe('1');
    expect(localStorage.getItem('cf:internalTransfersCollapsed')).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: /^Expand All$/ }));
    expect(screen.getByText('Retainers', { exact: true })).toBeInTheDocument();
    expect(localStorage.getItem('cf:internalTransfersCollapsed')).toBe('0');
  });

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