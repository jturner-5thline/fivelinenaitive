import { isPendingStale, runHarvestSync, type HarvestPage, type HarvestState, type HarvestSyncDeps } from './sync.ts';

const assert = (value: boolean, message = 'Assertion failed') => { if (!value) throw new Error(message); };
const NOW = '2026-12-03T05:00:00.000Z';
const OLD_RUN = '24f89638-1d48-4ad1-948b-2b496a5e0f45';
const baseState = (overrides: Partial<HarvestState> = {}): HarvestState => ({
  active_run: OLD_RUN, pending_run: null, next_page: 1, sync_through: '2026-11-16',
  last_synced_at: '2026-11-16T00:11:44.335Z', total_entries: 11746, last_error: null,
  updated_at: '2026-11-16T00:11:44.335Z', ...overrides,
});
const pageOf = (next: number | null, total = 11800): HarvestPage => ({ time_entries: [{ id: 1 }], next_page: next, total_pages: 3, total_entries: total });

function harness(initial: HarvestState | null, pages: Array<HarvestPage | Error>, clock: string[] = [NOW]) {
  let state = initial ? { ...initial } : null;
  const saved: Array<{ run: string; count: number }> = [];
  const fetched: number[] = [];
  let tick = 0;
  const deps: HarvestSyncDeps = {
    now: () => new Date(clock[Math.min(tick++, clock.length - 1)]),
    newRunId: () => 'new-run',
    loadState: () => Promise.resolve(state ? { ...state } : null),
    saveState: (patch) => { state = { ...(state ?? baseState({ active_run: null, total_entries: 0, last_synced_at: null })), ...patch, updated_at: NOW }; return Promise.resolve(); },
    fetchPage: (_through, page) => { fetched.push(page); const next = pages.shift(); if (!next) throw new Error('unexpected page'); if (next instanceof Error) throw next; return Promise.resolve(next); },
    saveEntries: (run, entries) => { saved.push({ run, count: entries.length }); return Promise.resolve(); },
  };
  return { deps, saved, fetched, state: () => state! };
}

Deno.test('a scheduled run imports every page and only then publishes the new snapshot', async () => {
  const h = harness(baseState(), [pageOf(2), pageOf(3), pageOf(null)]);
  const result = await runHarvestSync(h.deps, 'scheduled');
  assert(result.status === 200 && result.body.done === true);
  assert(h.fetched.join() === '1,2,3');
  assert(h.saved.every((s) => s.run === 'new-run'), 'existing run rows must never be written');
  const s = h.state();
  assert(s.active_run === 'new-run' && s.pending_run === null && s.next_page === 1);
  assert(s.total_entries === 11800 && s.last_error === null && s.sync_through === '2026-12-03');
});

Deno.test('an existing active_run does not block a new run', async () => {
  const h = harness(baseState(), [pageOf(null)]);
  assert((await runHarvestSync(h.deps, 'scheduled')).body.done === true);
});

Deno.test('a failure is written to last_error and the published snapshot is kept', async () => {
  const h = harness(baseState(), [pageOf(2), new Error('Harvest request failed (503): unavailable')]);
  const result = await runHarvestSync(h.deps, 'scheduled');
  assert(result.status === 500);
  const s = h.state();
  assert(s.last_error === 'Harvest request failed (503): unavailable');
  assert(s.active_run === OLD_RUN && s.pending_run === null && s.next_page === 1);
  assert(s.last_synced_at === '2026-11-16T00:11:44.335Z' && s.total_entries === 11746);
});

Deno.test('a run stuck for over 30 minutes is abandoned and a fresh one starts', async () => {
  const stuck = baseState({ pending_run: 'stuck-run', next_page: 4, updated_at: '2026-12-03T04:00:00.000Z' });
  assert(isPendingStale(stuck, new Date(NOW)));
  const h = harness(stuck, [pageOf(null)]);
  await runHarvestSync(h.deps, 'scheduled');
  assert(h.fetched.join() === '1' && h.saved[0].run === 'new-run');
  assert(h.state().active_run === 'new-run' && h.state().pending_run === null);
});

Deno.test('a scheduled run steps aside while another run is still making progress', async () => {
  const live = baseState({ pending_run: 'live-run', next_page: 2, updated_at: '2026-12-03T04:50:00.000Z' });
  const h = harness(live, []);
  const result = await runHarvestSync(h.deps, 'scheduled');
  assert(result.body.skipped === 'in_progress' && h.fetched.length === 0);
  assert(h.state().pending_run === 'live-run' && h.state().last_error === null);
});

Deno.test('a scheduled run is skipped when a sync already completed in the last 20 hours', async () => {
  const h = harness(baseState({ last_synced_at: '2026-12-02T23:00:00.000Z' }), []);
  assert((await runHarvestSync(h.deps, 'scheduled')).body.skipped === 'up_to_date');
  const retry = harness(baseState({ last_synced_at: '2026-12-02T23:00:00.000Z', last_error: 'boom' }), [pageOf(null)]);
  assert((await runHarvestSync(retry.deps, 'scheduled')).body.done === true, 'a recorded failure is retried');
});

Deno.test('a scheduled run that exceeds its time budget records the timeout and clears the in-flight marker', async () => {
  const h = harness(baseState(), [pageOf(2), pageOf(3)], [NOW, '2026-12-03T05:00:10.000Z', '2026-12-03T05:02:00.000Z']);
  const result = await runHarvestSync(h.deps, 'scheduled');
  assert(result.status === 500 && String(result.body.error).includes('timed out'));
  assert(h.state().pending_run === null && h.state().active_run === OLD_RUN && String(h.state().last_error).includes('timed out'));
});

Deno.test('a snapshot that lost most of its entries is rejected before anything is written', async () => {
  const h = harness(baseState(), [pageOf(null, 12)]);
  const result = await runHarvestSync(h.deps, 'scheduled');
  assert(result.status === 500 && h.saved.length === 0);
  assert(h.state().active_run === OLD_RUN && String(h.state().last_error).includes('far fewer'));
});

Deno.test('a manual sync imports one page per request and resumes a live pending run', async () => {
  const first = harness(baseState(), [pageOf(2)]);
  const r1 = await runHarvestSync(first.deps, 'manual');
  assert(r1.body.done === false && first.state().pending_run === 'new-run' && first.state().next_page === 2);
  assert(first.state().active_run === OLD_RUN);
  const resumed = harness(baseState({ pending_run: 'live-run', next_page: 2, sync_through: '2026-12-02', updated_at: '2026-12-03T04:59:00.000Z' }), [new Error('network down')]);
  const r2 = await runHarvestSync(resumed.deps, 'manual');
  assert(r2.status === 500 && resumed.fetched.join() === '2');
  assert(resumed.state().pending_run === 'live-run' && resumed.state().last_error === 'network down', 'a live manual run stays resumable');
});
