// Decides which stored expenses and bills no longer exist in QuickBooks.
// A failed, partial or empty read is never treated as a deletion.
import { fetchAllRecords, findExistingIds, type QbQuery } from "../_shared/quickbooksApi.ts";

/** One run removes nothing when it would remove more than 20 rows or 2% of a realm's rows, whichever is larger. */
export const SAFETY_MIN_ROWS = 20;
export const SAFETY_SHARE = 0.02;
export const safetyLimit = (liveCount: number) => Math.max(SAFETY_MIN_ROWS, liveCount * SAFETY_SHARE);

/** QuickBooks keeps change data capture for 30 days. */
export const CDC_LOOKBACK_DAYS = 29;

export type Entity = "Purchase" | "Bill";
export type Method = "change_data_capture" | "full_comparison";

export interface LiveRow {
  qb_id: string;
  txn_date: string | null;
  total_amt: number | null;
  synced_at: string | null;
}

export type CheckStatus =
  | "nothing" // nothing stored is missing from QuickBooks
  | "listed" // would be removed; removal is off or this is a dry run
  | "removed"
  | "blocked_safety"
  | "skipped_empty"
  | "failed";

export interface CheckResult {
  status: CheckStatus;
  liveCount: number | null;
  candidates: LiveRow[];
  removed: number;
  message?: string;
}

/** Stored rows absent from a complete list of QuickBooks Ids. Rows copied after the read began are left alone. */
export function missingFromQuickBooks(live: LiveRow[], inQuickBooks: Set<string>, readStartedAt: Date): LiveRow[] {
  return live.filter(
    (row) => !inQuickBooks.has(row.qb_id) && !(row.synced_at && new Date(row.synced_at) >= readStartedAt),
  );
}

/** Ids that change data capture reports as deleted; throws if the answer is unreadable. */
export function cdcDeletedIds(response: any, entity: Entity): Set<string> {
  const sets = response?.CDCResponse;
  if (!Array.isArray(sets) || sets.some((set) => !Array.isArray(set?.QueryResponse))) {
    throw new Error("Unreadable change data capture answer from QuickBooks");
  }
  const ids = new Set<string>();
  for (const set of sets) {
    for (const part of set.QueryResponse) {
      if (part?.Fault) throw new Error("QuickBooks reported a fault in change data capture");
      for (const item of part?.[entity] ?? []) {
        if (item?.status === "Deleted" && item.Id) ids.add(item.Id);
      }
    }
  }
  return ids;
}

export interface CheckInput {
  entity: Entity;
  method: Method;
  query: QbQuery;
  /** The change data capture answer; used by that method only. */
  changes: () => Promise<any>;
  liveRows: () => Promise<LiveRow[]>;
  /** Archives and removes in one step; returns how many moved. */
  remove: (ids: string[], reason: string) => Promise<number>;
  removalEnabled: boolean;
  dryRun: boolean;
  now?: () => Date;
}

export const REASONS: Record<Method, string> = {
  change_data_capture: "Deleted in QuickBooks (change data capture)",
  full_comparison: "Not found in QuickBooks (full ID comparison)",
};

export async function checkDeletions(input: CheckInput): Promise<CheckResult> {
  const { entity, method, query } = input;
  let live: LiveRow[];
  let candidates: LiveRow[];
  try {
    if (method === "full_comparison") {
      const startedAt = (input.now ?? (() => new Date()))();
      // Throws unless every page arrived.
      const records = await fetchAllRecords(query, entity);
      live = await input.liveRows();
      if (records.length === 0 && live.length > 0) {
        return {
          status: "skipped_empty", liveCount: live.length, candidates: [], removed: 0,
          message: "QuickBooks returned no records; nothing is treated as deleted",
        };
      }
      candidates = missingFromQuickBooks(live, new Set(records.map((r) => r.Id)), startedAt);
      if (candidates.length) {
        // Asked for by Id, so a record that shifted between pages is not taken for deleted.
        const still = await findExistingIds(query, entity, candidates.map((r) => r.qb_id));
        candidates = candidates.filter((row) => !still.has(row.qb_id));
      }
    } else {
      const deleted = cdcDeletedIds(await input.changes(), entity);
      live = await input.liveRows();
      candidates = live.filter((row) => deleted.has(row.qb_id));
    }
  } catch (e) {
    return {
      status: "failed", liveCount: null, candidates: [], removed: 0,
      message: e instanceof Error ? e.message : String(e),
    };
  }

  const result = { liveCount: live.length, candidates, removed: 0 };
  if (candidates.length === 0) return { ...result, status: "nothing" };
  if (candidates.length > safetyLimit(live.length)) {
    return {
      ...result,
      status: "blocked_safety",
      message: `Safety stop: ${candidates.length} of ${live.length} rows is more than the ${Math.floor(safetyLimit(live.length))} allowed in one run. Nothing removed; review the list.`,
    };
  }
  if (input.dryRun || !input.removalEnabled) return { ...result, status: "listed" };
  try {
    const removed = await input.remove(candidates.map((r) => r.qb_id), REASONS[method]);
    return { ...result, status: "removed", removed };
  } catch (e) {
    return { ...result, status: "failed", message: e instanceof Error ? e.message : String(e) };
  }
}
