import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Deal } from '@/types/deal';
import { PreferencesProvider, usePreferences } from '@/contexts/PreferencesContext';

const grayedRef = vi.hoisted(() => ({ current: false }));
const pipelinesRef = vi.hoisted(() => ({ current: [] as Array<{ id: string; name: string }> }));

vi.mock('@/hooks/useGrayedOutControl', () => ({ useGrayedOutControl: () => grayedRef.current }));
vi.mock('@/hooks/useDealEngagementOptions', () => ({ useDealEngagementOptions: () => ({ labelFor: (v: string) => v }) }));
vi.mock('@/contexts/DealsContext', () => ({ useDealsContext: () => ({ updateDeal: vi.fn() }) }));
vi.mock('@/hooks/useAdminRole', () => ({ useAdminRole: () => ({ isAdmin: true }) }));
vi.mock('@/contexts/PipelineContext', () => ({ usePipelineContext: () => ({ pipelines: pipelinesRef.current }) }));
vi.mock('./InlineStatusDropdown', () => ({ InlineStatusDropdown: () => null }));
vi.mock('./InlineStageDropdown', () => ({ InlineStageDropdown: () => null }));
vi.mock('./TimeInStageBadge', () => ({ TimeInStageText: () => null }));
vi.mock('./FlagNoteDialog', () => ({ FlagNoteDialog: () => null }));
vi.mock('@/components/deal/DraftAndSendDialog', () => ({ DraftAndSendDialog: () => null }));
vi.mock('./MoveToPipelineDialog', () => ({
  MoveToPipelineDialog: ({ isOpen }: { isOpen: boolean }) => (isOpen ? <div>move dialog open</div> : null),
}));

import { DealListCardRow } from './DealListCardRow';

const deal = {
  id: 'd1',
  company: 'Acme',
  value: 1_000_000,
  stage: 's1',
  status: 'on-track',
  pipelineId: 'p1',
  updatedAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  milestones: [],
} as unknown as Deal;

function ToggleSetting() {
  const { updatePreference } = usePreferences();
  return <button onClick={() => updatePreference('showDraftStatusReportButton', true)}>turn on</button>;
}

function renderRow() {
  return render(
    <MemoryRouter>
      <PreferencesProvider>
        <ToggleSetting />
        <DealListCardRow deal={deal} onStatusChange={() => {}} onToggleFlag={async () => {}} onMarkReviewed={() => {}} />
      </PreferencesProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  grayedRef.current = false;
  localStorage.clear();
  pipelinesRef.current = [{ id: 'p1', name: 'Active Pipeline' }, { id: 'p2', name: 'In Development' }];
});

describe('DealListCardRow — Draft status report setting', () => {
  it('hides the button by default (setting is off)', () => {
    renderRow();
    expect(screen.queryByRole('button', { name: 'Draft status report' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Email client contact' })).toBeInTheDocument();
  });

  it('keeps the button visible but inactive when Status Report is grayed out', () => {
    grayedRef.current = true;
    renderRow();
    fireEvent.click(screen.getByRole('button', { name: 'turn on' }));
    expect(screen.getByRole('button', { name: 'Draft status report' })).toBeDisabled();
  });

  it('stays hidden for someone with older saved settings that lack the new option', () => {
    localStorage.setItem('user-preferences', JSON.stringify({ currencyFormat: 'full' }));
    renderRow();
    expect(screen.queryByRole('button', { name: 'Draft status report' })).not.toBeInTheDocument();
  });

  it('shows the button once the setting is turned on, and remembers it', () => {
    renderRow();
    fireEvent.click(screen.getByRole('button', { name: 'turn on' }));
    expect(screen.getByRole('button', { name: 'Draft status report' })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('user-preferences')!).showDraftStatusReportButton).toBe(true);
  });
});

describe('DealListCardRow — row actions', () => {
  it('opens Move to pipeline from the row', () => {
    renderRow();
    expect(screen.queryByText('move dialog open')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move to pipeline' }));
    expect(screen.getByText('move dialog open')).toBeInTheDocument();
  });

  it('hides Move to pipeline when there is only one pipeline', () => {
    pipelinesRef.current = [{ id: 'p1', name: 'Active Pipeline' }];
    renderRow();
    expect(screen.queryByRole('button', { name: 'Move to pipeline' })).not.toBeInTheDocument();
  });

  it('hides Move to pipeline for a Distressed Debt deal, which can never leave its pipeline', () => {
    pipelinesRef.current = [{ id: 'p1', name: 'Distressed Debt' }, { id: 'p2', name: 'Active Pipeline' }];
    renderRow();
    expect(screen.queryByRole('button', { name: 'Move to pipeline' })).not.toBeInTheDocument();
  });

  it('labels the flag button and reveals it for keyboard focus and touch', () => {
    renderRow();
    const flag = screen.getByRole('button', { name: 'Flag for discussion' });
    expect(flag.className).toContain('focus-visible:opacity-100');
    expect(flag.className).toContain('[@media(hover:none)]:opacity-100');
  });
});
