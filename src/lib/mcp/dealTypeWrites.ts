/**
 * Deal Type writes shared by update_deal and bulk_set_deal_types.
 * deals.deal_type is stored exactly as the app's Deal Type control writes it:
 * a JSON array string of workspace Deal Type ids, or null when empty.
 * The save goes through the invoker `mcp_set_deal_types` RPC (row lock, expected
 * current value, deal activity + audit log in the same transaction).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { DealTypeOption } from "../deals/dealOptions";
import { parseStoredDealTypes, resolveDealTypeId } from "./dealTypeFilter";

export type DealTypeMode = "replace" | "add";
export type DealTypeSource = "mcp update_deal" | "mcp bulk_set_deal_types";

export interface DealTypePlan {
  /** Ids that would be stored, in order. */
  next: string[];
  /** Exact column value that would be written. */
  stored: string | null;
  changed: boolean;
  /** Set when the existing value was not a list of workspace Deal Type ids. */
  note?: string;
}

export function validDealTypesText(types: DealTypeOption[]): string {
  return types.map((t) => `${t.id} (${t.label})`).join(", ");
}

/** Ids for ids/labels (case-insensitive, duplicates dropped); unknown values are an error listing the valid ones. */
export function resolveDealTypeList(input: string[], types: DealTypeOption[]): { ids: string[] } | { error: string } {
  const ids: string[] = [];
  const invalid: string[] = [];
  for (const raw of input) {
    const id = resolveDealTypeId(raw, types);
    if (!id) invalid.push(String(raw));
    else if (!ids.includes(id)) ids.push(id);
  }
  if (invalid.length) return { error: `Invalid deal type: ${invalid.map((v) => `"${v}"`).join(", ")}. Valid values: ${validDealTypesText(types)}. New deal types cannot be created here.` };
  return { ids };
}

/** The stored value as a plain list when it is a JSON array, else null (free text, empty or broken JSON). */
function storedArray(raw: unknown): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim().startsWith("[")) return null;
  try { const parsed = JSON.parse(raw); return Array.isArray(parsed) ? parsed : null; } catch { return null; }
}

/** What a replace/add would store for a deal whose column currently holds `raw`. */
export function planDealTypeChange(raw: unknown, ids: string[], mode: DealTypeMode, types: DealTypeOption[]): DealTypePlan {
  const text = typeof raw === "string" ? raw.trim() : "";
  const list = storedArray(raw);
  const recognized = parseStoredDealTypes(raw, types);
  const clean = list !== null && list.length === recognized.length && list.every((v, i) => v === recognized[i]);
  let note: string | undefined;
  if (text && list === null) {
    note = recognized.length
      ? `Existing value was free text ("${text}"), read as ${recognized.join(", ")}.`
      : `Existing value was free text ("${text}"), not a Deal Type; treated as empty.`;
  } else if (list !== null && !clean) {
    note = `Existing value held entries that are not workspace Deal Types; only ${recognized.length ? recognized.join(", ") : "none"} kept.`;
  }
  const next = mode === "add" ? [...recognized, ...ids.filter((id) => !recognized.includes(id))] : ids;
  const stored = next.length ? JSON.stringify(next) : null;
  // Equal only when the column already holds exactly this list (or is already empty).
  const sameList = (list === null ? !text : clean) && next.length === recognized.length && next.every((id, i) => id === recognized[i]);
  return { next, stored, changed: !sameList, ...(note && mode === "add" ? { note } : {}) };
}

export interface DealTypeWriteItem { deal_id: string; expected: string | null; deal_type: string | null }
export interface DealTypeWriteResult { deal_id: string; status: "changed" | "no_change" | "error"; error?: string; deal_type?: string | null }

/** Apply planned changes; each item is saved (with its activity/audit rows) or reported, independently. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function applyDealTypeChanges(sb: SupabaseClient<any, any, any>, items: DealTypeWriteItem[], source: DealTypeSource): Promise<Map<string, DealTypeWriteResult>> {
  const out = new Map<string, DealTypeWriteResult>();
  if (!items.length) return out;
  const { data, error } = await sb.rpc("mcp_set_deal_types", { p_items: items, p_source: source });
  if (error) throw new Error(error.message);
  for (const r of (data ?? []) as DealTypeWriteResult[]) out.set(String(r.deal_id), r);
  return out;
}
