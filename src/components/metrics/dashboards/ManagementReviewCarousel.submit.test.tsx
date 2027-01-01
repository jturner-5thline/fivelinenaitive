/**
 * Submit on the JT / JM / SW reports: save first, lock only if that save worked.
 *
 * The carousel, the report page, useQuarterlyReportState and
 * useInsightsReportSubmission are all real. Only the database, the email
 * function and the rich-text editor are fakes, so nothing leaves the test.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_REPORT_LAYOUT } from '@/lib/insightsReports';

const h = vi.hoisted(() => {
  const state = {
    config: {} as Record<string, any>,
    submissions: {} as Record<string, any>,
    log: [] as string[],
    period: null as null | { view: string; period: string; label: string },
    load: 'ok' as 'ok' | 'fail' | 'hang',
    /** One entry per save call, consumed in order. */
    saves: [] as Array<'ok' | 'error' | 'throw' | { wait: Promise<unknown> }>,
    setUploading: null as null | ((v: boolean) => void),
  };
  const company = { id: 'company-1' };
  const user = { id: 'user-1', email: 'tester@example.com', user_metadata: { display_name: 'Tester' } };
  const toast = { error: vi.fn(), success: vi.fn() };
  const invoke = vi.fn(async () => ({ data: null, error: null }));
  const rpc = vi.fn(async (_name: string, args: any) => {
    const mode = state.saves.shift() ?? 'ok';
    state.log.push('save:start');
    if (typeof mode === 'object') await mode.wait;
    if (mode === 'throw') throw new Error('network down');
    if (mode === 'error') return { error: { message: 'Access denied: not a company member' } };
    state.config[args._config_key] = JSON.parse(JSON.stringify(args._config_value));
    state.log.push('save:done');
    return { error: null };
  });
  const upsert = vi.fn((payload: any) => {
    state.log.push('submit');
    const key = `${payload.report_key}|${payload.period_key}`;
    const row = { id: key, ...state.submissions[key], ...JSON.parse(JSON.stringify(payload)) };
    state.submissions[key] = row;
    return { select: () => ({ single: async () => ({ data: row, error: null }) }) };
  });
  const from = (table: string) => {
    const filters: Record<string, any> = {};
    const query: any = {
      select: () => query,
      eq: (column: string, value: any) => { filters[column] = value; return query; },
      maybeSingle: async () => {
        if (table === 'insights_report_submissions') {
          return { data: state.submissions[`${filters.report_key}|${filters.period_key}`] ?? null, error: null };
        }
        if (state.load === 'hang') return new Promise(() => {});
        if (state.load === 'fail') return { data: null, error: new Error('load failed') };
        return { data: { fpa_dashboard_config: JSON.parse(JSON.stringify(state.config)) }, error: null };
      },
      upsert,
      insert: async () => ({ error: null }),
    };
    return query;
  };
  const channel: any = { on: () => channel, subscribe: () => channel };
  const supabase = { from, rpc, functions: { invoke }, channel: () => channel, removeChannel: () => {} };
  return { state, company, user, toast, invoke, rpc, upsert, supabase };
});

vi.mock('@/integrations/supabase/client', () => ({ supabase: h.supabase }));
vi.mock('@/hooks/useCompany', () => ({ useCompany: () => ({ company: h.company }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/hooks/useGrayedOutControl', () => ({ useGrayedOutControl: () => false }));
vi.mock('@/hooks/useCompanyDashboardConfig', () => ({
  useCompanyDashboardConfig: () => ({ config: DEFAULT_REPORT_LAYOUT, isLoaded: true }),
}));
vi.mock('@/contexts/InsightsTimeframeContext', () => ({
  useInsightsTimeframeOptional: () => (h.state.period ? { reportingPeriod: h.state.period } : null),
}));
vi.mock('@/components/insights/InsightsNarrativeEditor', () => ({
  InsightsNarrativeEditor: (props: any) => {
    h.state.setUploading = props.onUploadingChange;
    return <textarea aria-label="Narrative" value={props.value ?? ''} onChange={(e) => props.onChange(e.target.value)} />;
  },
}));
vi.mock('./WhatWorkingSections', () => ({ default: () => null }));
vi.mock('./qir/QirContextualComments', () => ({ QirContextualComments: () => null }));
vi.mock('./qir/QirVersionHistoryButton', () => ({ QirVersionHistoryButton: () => null }));
vi.mock('./qir/AddKpiDialog', () => ({ AddKpiDialog: () => null }));
vi.mock('./qir/KpiDrillDownDialog', () => ({ KpiDrillDownDialog: () => null }));
vi.mock('@/components/insights/comments/SurfaceSelectionBubble', () => ({ SurfaceSelectionBubble: () => null }));
vi.mock('./ManagementReviewDashboard', () => ({ ManagementReviewDashboard: () => null }));
vi.mock('./BenchmarkForecastsPage', () => ({ BenchmarkForecastsPage: () => null }));
vi.mock('./KeyMetricsPage', () => ({ KeyMetricsPage: () => null }));
vi.mock('@/components/insights/AgendaEditor', () => ({ AgendaEditor: () => null }));
vi.mock('@/components/insights/comments/InsightsUserCommentsDropdown', () => ({ InsightsUserCommentsDropdown: () => null }));
vi.mock('@/components/insights/InsightsContextualSurface', () => ({ InsightsContextualSurface: ({ children }: any) => children }));
vi.mock('./InsightsReportingBar', () => ({ InsightsReportingBar: ({ tabsSlot, actionsSlot }: any) => <>{tabsSlot}{actionsSlot}</> }));

// The real hook, with only the identity of `save` held steady. It changes on
// every render, and the carousel re-renders each time it does, which React's
// test flushing never gets to the end of. The save that runs is the real one.
vi.mock('./QuarterlyInsightsReport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./QuarterlyInsightsReport')>();
  const { useCallback, useRef } = await import('react');
  return {
    ...actual,
    useQuarterlyReportState: (...args: Parameters<typeof actual.useQuarterlyReportState>) => {
      const report = actual.useQuarterlyReportState(...args);
      const latest = useRef(report.save);
      latest.current = report.save;
      const save = useCallback<typeof report.save>((...a) => latest.current(...a), []);
      return { ...report, save };
    },
  };
});

import { ManagementReviewCarousel } from './ManagementReviewCarousel';

const KEY = 'qir:report-1:quarterly:q1-2026';
const ROW = 'report-1|quarterly:q1-2026';
const NOT_SAVED = "Not submitted. Your changes didn't save. Try again.";
const NOT_LOADED = "Not submitted. The report didn't load. Refresh and try again.";

const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const narrative = () => screen.getByLabelText('Narrative') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(narrative(), { target: { value } });
const button = (name: RegExp) => screen.getByRole('button', { name });
const submitButton = () => button(/^(Submit|Resubmit|Submitting…)$/);
const press = async () => { fireEvent.click(submitButton()); await tick(); };
const snapshot = () => h.state.submissions[ROW]?.content_snapshot;
const deferred = () => {
  let resolve!: () => void;
  const wait = new Promise<void>((r) => { resolve = r; });
  return { wait, resolve };
};
function tree() {
  return <MemoryRouter initialEntries={['/insights?tab=jt']}><ManagementReviewCarousel /></MemoryRouter>;
}
async function open() {
  const view = render(tree());
  await tick();
  return view;
}
const expectNothingSent = () => {
  expect(h.upsert).not.toHaveBeenCalled();
  expect(h.invoke).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.clearAllMocks();
  h.state.config = { [KEY]: { narrative: 'Old text' } };
  h.state.submissions = {};
  h.state.log = [];
  h.state.period = null;
  h.state.load = 'ok';
  h.state.saves = [];
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Submit saves the report first', () => {
  it('saves, then submits, then emails, and the copy matches the saved report', async () => {
    await open();
    type('New text');
    await press();
    expect(h.state.log).toEqual(['save:start', 'save:done', 'submit']);
    expect(h.state.config[KEY].narrative).toBe('New text');
    expect(snapshot()).toEqual(h.state.config[KEY]);
    expect(h.invoke).toHaveBeenCalledTimes(4);
    expect(h.upsert.mock.invocationCallOrder[0]).toBeLessThan(h.invoke.mock.invocationCallOrder[0]);
    // The autosave that was still waiting is covered by that save: no second write.
    await tick(5000);
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it.each(['error', 'throw'] as const)('stops when the save fails (%s): nothing locked or sent, edits kept', async (mode) => {
    await open();
    type('New text');
    h.state.saves = [mode, mode];
    await press();
    expectNothingSent();
    expect(h.toast.error.mock.calls).toEqual([[NOT_SAVED]]);
    expect(narrative().value).toBe('New text');
    expect(screen.getAllByRole('button', { name: 'Save changes' }).length).toBeGreaterThan(0);
    expect(submitButton()).toBeEnabled();
    expect(h.state.config[KEY].narrative).toBe('Old text');
    // The waiting autosave still runs, and adds no second error if it fails too.
    await tick(1500);
    expect(h.rpc).toHaveBeenCalledTimes(2);
    expect(h.toast.error.mock.calls).toEqual([[NOT_SAVED]]);
  });

  it('retries the waiting autosave after a failed Submit', async () => {
    await open();
    type('New text');
    h.state.saves = ['error'];
    await press();
    await tick(1500);
    expect(h.state.config[KEY].narrative).toBe('New text');
    expectNothingSent();
  });

  it('does not write the report again when there is nothing to save', async () => {
    await open();
    await press();
    expect(h.rpc).not.toHaveBeenCalled();
    expect(snapshot().narrative).toBe('Old text');
    expect(h.invoke).toHaveBeenCalledTimes(4);
  });

  it('Resubmit saves first too', async () => {
    h.state.submissions[ROW] = { id: ROW, status: 'draft', submit_count: 1, audit: [] };
    await open();
    type('Second version');
    expect(submitButton()).toHaveTextContent('Resubmit');
    await press();
    expect(h.state.log).toEqual(['save:start', 'save:done', 'submit']);
    expect(snapshot()).toEqual(h.state.config[KEY]);
    expect(h.state.submissions[ROW].submit_count).toBe(2);
    expect(h.invoke.mock.calls[0]).toMatchObject(['send-app-email', { body: { templateData: { state: 'resubmitted' } } }]);
  });

  it('waits for an autosave already running, so an older write cannot land last', async () => {
    await open();
    const slow = deferred();
    h.state.saves = [{ wait: slow.wait }];
    type('First');
    await tick(1300); // autosave is now in flight
    type('Second');
    await press();
    expect(h.upsert).not.toHaveBeenCalled();
    slow.resolve();
    await tick(5000);
    expect(h.state.config[KEY].narrative).toBe('Second');
    expect(snapshot()).toEqual(h.state.config[KEY]);
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });
});

describe('Submit on a report that did not load', () => {
  it.each(['hang', 'fail'] as const)('neither saves nor submits (%s)', async (load) => {
    h.state.load = load;
    await open();
    await press();
    expect(h.toast.error.mock.calls).toEqual([[NOT_LOADED]]);
    expect(h.rpc).not.toHaveBeenCalled();
    expectNothingSent();
  });
});

describe('while Submit is running', () => {
  it('holds input, shows Submitting… and a double click submits once', async () => {
    const { container } = await open();
    type('New text');
    const slow = deferred();
    h.state.saves = [{ wait: slow.wait }];
    const target = submitButton();
    fireEvent.click(target);
    fireEvent.click(target);
    await tick(5000);
    expect(target).toBeDisabled();
    expect(target).toHaveTextContent('Submitting…');
    expect(container.querySelector('[inert]')).toContainElement(narrative());
    // Another tab cannot be opened from under the save.
    fireEvent.click(screen.getByRole('tab', { name: /^JM$/ }));
    expect(screen.getByRole('tab', { name: /^JT$/ })).toHaveAttribute('aria-selected', 'true');
    slow.resolve();
    await tick();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.invoke).toHaveBeenCalledTimes(4);
    expect(container.querySelector('[inert]')).toBeNull();
  });

  it('still submits the clicked period if the period changes during the save', async () => {
    h.state.config['qir:report-1:quarterly:q2-2026'] = { narrative: 'Second quarter' };
    const view = await open();
    type('First quarter');
    const slow = deferred();
    h.state.saves = [{ wait: slow.wait }];
    await press();
    h.state.period = { view: 'quarter', period: '2026-Q2', label: 'Q2 2026' };
    view.rerender(tree());
    await tick();
    slow.resolve();
    await tick(5000);
    expect(h.upsert).toHaveBeenCalledTimes(1);
    expect(h.upsert.mock.calls[0][0]).toMatchObject({ report_key: 'report-1', period_key: 'quarterly:q1-2026' });
    expect(snapshot().narrative).toBe('First quarter');
    expect(h.state.config['qir:report-1:quarterly:q2-2026']).toEqual({ narrative: 'Second quarter' });
    // The period now on screen keeps its own text and is not shown as locked.
    expect(narrative().value).toBe('Second quarter');
    expect(submitButton()).toHaveTextContent('Submit');
  });

  it('will not submit while a file is still uploading', async () => {
    await open();
    act(() => h.state.setUploading?.(true));
    await press();
    expect(h.toast.error).toHaveBeenCalledWith('Not submitted. A file is still uploading. Try again when it finishes.');
    expectNothingSent();
  });
});
