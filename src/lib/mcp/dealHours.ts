/**
 * Pure helpers for the deal-hours connector tools. They mirror the app's own
 * screens: weeks are keyed by their Monday (Log Hours, Hours per Deal), and
 * "missing hours" is the Hours per Deal list (open Active Pipeline deals).
 */
import { isExcludedDealName } from "./insights";

export const HOURS_PHASES = ["pre_signing", "post_signing"] as const;
export type HoursPhase = (typeof HOURS_PHASES)[number];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Monday (YYYY-MM-DD) of the week containing the given calendar date. */
export function mondayOf(date: string): string {
  if (!ISO_DATE.test(date)) throw new Error(`Invalid date "${date}" (use YYYY-MM-DD).`);
  const [y, m, d] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  if (utc.getUTCMonth() !== m - 1 || utc.getUTCDate() !== d) throw new Error(`Invalid date "${date}".`);
  const day = utc.getUTCDay();
  utc.setUTCDate(utc.getUTCDate() + (day === 0 ? -6 : 1 - day));
  return utc.toISOString().slice(0, 10);
}

export function currentWeekMonday(now: Date = new Date()): string {
  return mondayOf(now.toISOString().slice(0, 10));
}

export type HoursWriteInput = {
  entry_id?: string;
  deal_id?: string;
  date?: string;
  phase?: HoursPhase;
  hours?: number;
  mode?: "set" | "add";
};

export type HoursRpcEntry =
  | { op: "set" | "add"; deal_id: string; week_start_date: string; phase: HoursPhase; hours: number }
  | { op: "update"; entry_id: string; week_start_date?: string; hours?: number }
  | { op: "delete"; entry_id: string };

/**
 * Turn connector input into the write routine's entries. An item either names
 * an existing entry (entry_id + new hours and/or date) or a deal, week and
 * phase. Throws a caller-readable message naming the offending item.
 */
export function toHoursRpcEntries(items: HoursWriteInput[]): HoursRpcEntry[] {
  const seen = new Set<string>();
  return items.map((item, i) => {
    const at = `entries[${i}]`;
    if (item.hours !== undefined && !(item.hours >= 0 && item.hours <= 168)) {
      throw new Error(`${at}: hours must be between 0 and 168.`);
    }
    if (item.entry_id) {
      if (item.deal_id || item.phase || item.mode) {
        throw new Error(`${at}: with entry_id only hours and date can change; phase and deal cannot be changed on an existing entry.`);
      }
      if (item.hours === undefined && !item.date) throw new Error(`${at}: give hours and/or date to change.`);
      if (seen.has(item.entry_id)) throw new Error(`${at}: entry ${item.entry_id} appears more than once.`);
      seen.add(item.entry_id);
      return {
        op: "update" as const,
        entry_id: item.entry_id,
        ...(item.date ? { week_start_date: mondayOf(item.date) } : {}),
        ...(item.hours !== undefined ? { hours: item.hours } : {}),
      };
    }
    if (!item.deal_id || !item.date || !item.phase || item.hours === undefined) {
      throw new Error(`${at}: deal_id, date, phase and hours are required (or entry_id to edit an existing entry).`);
    }
    const week = mondayOf(item.date);
    const mode = item.mode ?? "set";
    const key = `${item.deal_id}:${week}:${item.phase}`;
    if (mode === "set" && seen.has(key)) throw new Error(`${at}: duplicate deal, week and phase in this batch.`);
    seen.add(key);
    return { op: mode, deal_id: item.deal_id, week_start_date: week, phase: item.phase, hours: item.hours };
  });
}

/** The write routines return all-null rows for "no row"; show those as null. */
export function rowOrNull<T>(row: T): T | null {
  if (!row || typeof row !== "object") return null;
  return (row as { id?: unknown }).id == null ? null : row;
}

export type MissingHoursDeal = { id: string; company: string | null; stage: string | null };

/** Split the Hours per Deal list into deals with and without an entry from the caller. */
export function splitMissingHours<D extends MissingHoursDeal>(
  deals: D[],
  entries: Array<{ deal_id: string; phase: string; hours: number | string | null }>,
) {
  const byDeal = new Map<string, { pre_signing: number; post_signing: number }>();
  for (const e of entries) {
    const row = byDeal.get(e.deal_id) ?? { pre_signing: 0, post_signing: 0 };
    if (e.phase === "post_signing") row.post_signing += Number(e.hours) || 0;
    else row.pre_signing += Number(e.hours) || 0;
    byDeal.set(e.deal_id, row);
  }
  const eligible = deals.filter((d) => !isExcludedDealName(d.company));
  return {
    missing: eligible.filter((d) => !byDeal.has(d.id)),
    logged: eligible.filter((d) => byDeal.has(d.id)).map((d) => ({ ...d, hours: byDeal.get(d.id)! })),
  };
}

const normName = (s: string | null | undefined) =>
  (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|ltd|corp|co|company|the)\b/g, " ").replace(/\s+/g, " ").trim();

/**
 * Harvest has no deal link, so entries are matched by name only: the Harvest
 * client or project name must equal the deal name, or contain it as whole words.
 */
export function harvestNameMatches(dealName: string | null, clientName: string | null, projectName: string | null): boolean {
  const deal = normName(dealName);
  if (deal.length < 3) return false;
  return [clientName, projectName].some((raw) => {
    const name = normName(raw);
    return name === deal || ` ${name} `.includes(` ${deal} `);
  });
}
