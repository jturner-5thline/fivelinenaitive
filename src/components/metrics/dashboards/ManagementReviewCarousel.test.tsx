import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_REPORT_LAYOUT } from '@/lib/insightsReports';

const mocks = vi.hoisted(() => ({
  layout: { config: { tabs: [] as { id: string; label: string }[] }, isLoaded: false },
  dirty: false,
  save: vi.fn(async () => true),
  error: vi.fn(),
}));
vi.mock('@/hooks/useCompanyDashboardConfig', () => ({ useCompanyDashboardConfig: () => mocks.layout }));
vi.mock('@/contexts/InsightsTimeframeContext', () => ({ useInsightsTimeframeOptional: () => null }));
vi.mock('@/hooks/useInsightsReportSubmission', () => ({ useInsightsReportSubmission: () => ({ isLocked: false, row: null }) }));
vi.mock('sonner', () => ({ toast: { error: mocks.error } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('./ManagementReviewDashboard', () => ({ ManagementReviewDashboard: () => null }));
vi.mock('./BenchmarkForecastsPage', () => ({ BenchmarkForecastsPage: () => null }));
vi.mock('./KeyMetricsPage', () => ({ KeyMetricsPage: () => null }));
vi.mock('@/components/insights/AgendaEditor', () => ({ AgendaEditor: () => null }));
vi.mock('@/components/insights/comments/InsightsUserCommentsDropdown', () => ({ InsightsUserCommentsDropdown: () => null }));
vi.mock('@/components/insights/InsightsContextualSurface', () => ({ InsightsContextualSurface: ({ children }) => children }));
vi.mock('./InsightsReportingBar', () => ({ InsightsReportingBar: ({ tabsSlot }) => tabsSlot }));
vi.mock('./QuarterlyInsightsReport', () => ({
  QuarterlyReportPrintStyles: () => null,
  QuarterlyInsightsReportPage: ({ reportKey }) => <div data-testid="report">{reportKey}</div>,
  useQuarterlyReportState: () => ({ state: {}, save: mocks.save, canEdit: true, isDirty: mocks.dirty }),
}));
import { ManagementReviewCarousel } from './ManagementReviewCarousel';

function Harness() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate('?tab=sw')}>New SW link</button>
    <button onClick={() => navigate('?tab=jt&period=2026-11')}>Change period</button>
    <ManagementReviewCarousel /></>;
}
function app(url = '/insights?tab=jt') {
  return <MemoryRouter initialEntries={[url]}><Harness /></MemoryRouter>;
}
const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}$`) });

beforeEach(() => {
  mocks.layout = { config: DEFAULT_REPORT_LAYOUT, isLoaded: false };
  mocks.dirty = false;
  mocks.error.mockClear();
});
afterEach(cleanup);

describe('report tab deep links', () => {
  it('does not reset manual navigation when layout finishes loading or refreshes', () => {
    const view = render(app());
    expect(tab('JT')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tab('Forecasts'));
    mocks.layout = { config: { tabs: [...DEFAULT_REPORT_LAYOUT.tabs] }, isLoaded: true };
    view.rerender(app());
    expect(tab('Forecasts')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tab('JM'));
    mocks.dirty = true;
    mocks.layout = { ...mocks.layout, config: { tabs: [...DEFAULT_REPORT_LAYOUT.tabs] } };
    view.rerender(app());
    expect(tab('JM')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('report')).toHaveTextContent('report-2');
  });

  it('ignores unrelated URL changes but opens a genuinely new tab link', () => {
    render(app());
    fireEvent.click(tab('Forecasts'));
    fireEvent.click(screen.getByText('Change period'));
    expect(tab('Forecasts')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByText('New SW link'));
    expect(tab('SW')).toHaveAttribute('aria-selected', 'true');
  });

  it('protects unsaved edits for a new link and does not retry it after a refresh', () => {
    mocks.dirty = true;
    const view = render(app());
    fireEvent.click(screen.getByText('New SW link'));
    expect(tab('JT')).toHaveAttribute('aria-selected', 'true');
    expect(mocks.error).toHaveBeenCalledWith('You have unsaved changes. Save the report before leaving this tab.');
    mocks.dirty = false;
    mocks.layout = { ...mocks.layout, isLoaded: true };
    view.rerender(app());
    expect(tab('JT')).toHaveAttribute('aria-selected', 'true');
  });

  it('resolves a custom link once its layout loads', () => {
    const view = render(app('/insights?tab=custom-team'));
    expect(tab('Dashboard')).toHaveAttribute('aria-selected', 'true');
    mocks.layout = { config: { tabs: [...DEFAULT_REPORT_LAYOUT.tabs, { id: 'custom-team', label: 'Team' }] }, isLoaded: true };
    view.rerender(app('/insights?tab=custom-team'));
    expect(tab('Team')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(tab('Forecasts'));
    mocks.layout = { ...mocks.layout, config: { tabs: [...mocks.layout.config.tabs] } };
    view.rerender(app('/insights?tab=custom-team'));
    expect(tab('Forecasts')).toHaveAttribute('aria-selected', 'true');
  });

  it('cancels a delayed custom link when the user chooses another tab', () => {
    const view = render(app('/insights?tab=custom-team'));
    fireEvent.click(tab('Forecasts'));
    mocks.layout = { config: { tabs: [...DEFAULT_REPORT_LAYOUT.tabs, { id: 'custom-team', label: 'Team' }] }, isLoaded: true };
    view.rerender(app('/insights?tab=custom-team'));
    expect(tab('Forecasts')).toHaveAttribute('aria-selected', 'true');
  });
});