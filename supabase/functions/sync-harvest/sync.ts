// Harvest sync orchestration, kept free of runtime imports so it can be tested with injected dependencies.
// active_run is the published snapshot every dashboard reads; it is only ever replaced by a newer complete run.
// pending_run is the in-flight marker, and is the only thing a timeout or failure clears.

export const PENDING_TIMEOUT_MS = 30 * 60 * 1000;
export const MIN_SCHEDULED_INTERVAL_MS = 20 * 60 * 60 * 1000;
export const SCHEDULED_BUDGET_MS = 90 * 1000;
const MAX_ERROR_LENGTH = 1000;

export interface HarvestState {
  active_run: string | null; pending_run: string | null; next_page: number;
  sync_through: string | null; last_synced_at: string | null; total_entries: number;
  last_error: string | null; updated_at: string | null;
}
export interface HarvestPage {
  time_entries: Record<string, unknown>[]; next_page: number | null;
  total_pages?: number; total_entries: number;
}
export interface HarvestSyncDeps {
  loadState(): Promise<HarvestState | null>;
  saveState(patch: Partial<HarvestState>): Promise<void>;
  fetchPage(through: string, page: number): Promise<HarvestPage>;
  saveEntries(run: string, entries: Record<string, unknown>[]): Promise<void>;
  now(): Date;
  newRunId(): string;
}
export type HarvestSyncMode = 'manual' | 'scheduled';
export interface HarvestSyncResult { status: number; body: Record<string, unknown> }

/** An unfinished run that has made no progress for 30 minutes is abandoned and must not block later runs. */
export function isPendingStale(state: Pick<HarvestState, 'pending_run' | 'updated_at'> | null, now: Date) {
  if (!state?.pending_run) return false;
  const updated = state.updated_at ? Date.parse(state.updated_at) : NaN;
  return Number.isNaN(updated) || now.getTime() - updated > PENDING_TIMEOUT_MS;
}

export function harvestErrorText(error: unknown) {
  const text = error instanceof Error ? error.message
    : typeof error === 'object' && error && 'message' in error ? String((error as { message: unknown }).message)
    : String(error ?? '');
  return (text || 'Harvest sync failed').slice(0, MAX_ERROR_LENGTH);
}

export async function runHarvestSync(deps: HarvestSyncDeps, mode: HarvestSyncMode, budgetMs = SCHEDULED_BUDGET_MS): Promise<HarvestSyncResult> {
  let clearPending = mode === 'scheduled';
  try {
    const state = await deps.loadState();
    const started = deps.now();
    const stale = isPendingStale(state, started);
    const pendingLive = Boolean(state?.pending_run) && !stale;
    clearPending = clearPending || stale;

    if (mode === 'scheduled') {
      if (pendingLive) return { status: 200, body: { done: false, skipped: 'in_progress' } };
      const last = state?.last_synced_at ? Date.parse(state.last_synced_at) : NaN;
      const recent = !Number.isNaN(last) && started.getTime() - last < MIN_SCHEDULED_INTERVAL_MS;
      if (!state?.pending_run && !state?.last_error && recent) return { status: 200, body: { done: false, skipped: 'up_to_date' } };
    }

    const resume = mode === 'manual' && pendingLive;
    const today = started.toISOString().slice(0, 10);
    const run = resume ? state!.pending_run! : deps.newRunId();
    const through = resume ? state!.sync_through ?? today : today;
    const previousTotal = state?.total_entries ?? 0;
    let page = resume ? state!.next_page : 1;

    for (;;) {
      const firstPage = page;
      const payload = await deps.fetchPage(through, page);
      if (!Array.isArray(payload?.time_entries)) throw new Error('Invalid Harvest response');
      // Never replace the published snapshot with one that lost most of its entries.
      if (previousTotal > 0 && payload.total_entries < previousTotal * 0.5) {
        throw new Error(`Harvest returned ${payload.total_entries} entries, far fewer than the ${previousTotal} already imported; the current data was kept`);
      }
      await deps.saveEntries(run, payload.time_entries);
      if (!payload.next_page) {
        await deps.saveState({
          active_run: run, pending_run: null, next_page: 1, sync_through: through,
          last_synced_at: deps.now().toISOString(), total_entries: payload.total_entries, last_error: null,
        });
        return { status: 200, body: { done: true, page: firstPage, totalPages: payload.total_pages, totalEntries: payload.total_entries } };
      }
      await deps.saveState({ pending_run: run, next_page: payload.next_page, sync_through: through, last_error: null });
      if (mode === 'manual') {
        return { status: 200, body: { done: false, page: firstPage, totalPages: payload.total_pages, totalEntries: payload.total_entries } };
      }
      page = payload.next_page;
      if (deps.now().getTime() - started.getTime() > budgetMs) {
        throw new Error(`Harvest sync timed out before page ${page} of ${payload.total_pages ?? '?'}; the current data was kept`);
      }
    }
  } catch (error) {
    const message = harvestErrorText(error);
    try {
      await deps.saveState(clearPending ? { last_error: message, pending_run: null, next_page: 1 } : { last_error: message });
    } catch (saveError) {
      console.error('[sync-harvest] could not record failure', harvestErrorText(saveError));
    }
    console.error('[sync-harvest]', mode, message);
    return { status: 500, body: { error: message } };
  }
}
