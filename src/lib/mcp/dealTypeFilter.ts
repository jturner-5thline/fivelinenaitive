/**
 * Read-only Deal Type filtering and breakdown shared by get_dashboard_tile_values
 * (Debt Advisory deal tiles, Avg. New Deal on Board) and get_pipeline_metrics.
 * deals.deal_type is a multi-select stored as a JSON array string of ids; older
 * deals hold free text or nothing. Anything that is not a workspace Deal Type
 * (id or label, case-insensitive) counts as "(none)". Never writes.
 */
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_DEAL_TYPES, parseDealTypesFromJson, type DealTypeOption } from "../deals/dealOptions";

export const NO_DEAL_TYPE = "(none)";
export type DealTypeMatch = "any" | "primary";
/** `filter` = requested type keys (ids and/or "(none)"), null when only a breakdown was asked for. */
export interface DealTypeScope { types: DealTypeOption[]; filter: string[] | null; match: DealTypeMatch; breakdown: boolean }

export const dealTypeInput = z
  .union([z.string().trim().min(1).max(80), z.array(z.string().trim().min(1).max(80)).min(1).max(20)])
  .optional()
  .describe('Filter by the deal\'s Deal Type: one value or a list, e.g. "abl" or ["abl","refinancing"]. Accepts the stored id ("growth-capital") or the label ("Growth Capital"), case-insensitive. Use "(none)" for deals with no valid deal type.');

export const dealTypeMatchInput = z
  .enum(["any", "primary"])
  .default("any")
  .describe('"any" (default): a deal matches if any of its deal types is requested, so a deal with two types counts under both. "primary": only the first deal type in the stored list counts, so the types add up exactly to the unfiltered total. Example: deal_type_match="primary".');

export const dealTypeBreakdownInput = z
  .enum(["deal_type"])
  .optional()
  .describe('breakdown="deal_type": keep each tile\'s normal value and add details.by_deal_type with one entry per workspace Deal Type plus "(none)" (zero values included).');

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();

/** Workspace Deal Type id for an id or label, or null when it is not a workspace Deal Type. */
export function resolveDealTypeId(value: unknown, types: DealTypeOption[]): string | null {
  const v = norm(value);
  if (!v) return null;
  return types.find((t) => norm(t.id) === v)?.id ?? types.find((t) => norm(t.label) === v)?.id ?? null;
}

/** Valid workspace Deal Type ids on a deal, in stored order (duplicates and unknown values dropped). */
export function parseStoredDealTypes(raw: unknown, types: DealTypeOption[]): string[] {
  let items: unknown[] = [];
  if (Array.isArray(raw)) items = raw;
  else if (typeof raw === "string" && raw.trim()) {
    const text = raw.trim();
    if (text.startsWith("[")) {
      try { const parsed = JSON.parse(text); items = Array.isArray(parsed) ? parsed : [text]; } catch { items = [text]; }
    } else items = [text];
  }
  const out: string[] = [];
  for (const item of items) {
    const id = resolveDealTypeId(item, types);
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** Breakdown keys a deal counts under: every valid type ("any") or only the first ("primary"); "(none)" when it has none. */
export function dealTypeKeys(ids: string[], match: DealTypeMatch): string[] {
  if (ids.length === 0) return [NO_DEAL_TYPE];
  return match === "primary" ? [ids[0]] : ids;
}

export function matchesDealType(ids: string[], wanted: string[], match: DealTypeMatch): boolean {
  return dealTypeKeys(ids, match).some((k) => wanted.includes(k));
}

/** Normalize tool input to type keys; unknown values are an error naming the valid ones. */
export function parseDealTypeInput(input: string | string[] | undefined, types: DealTypeOption[]): { filter: string[] | null; error?: string } {
  if (input == null) return { filter: null };
  const values = (Array.isArray(input) ? input : [input]).map((v) => v.trim()).filter(Boolean);
  if (values.length === 0) return { filter: null };
  const out: string[] = [];
  for (const v of values) {
    const key = norm(v) === NO_DEAL_TYPE ? NO_DEAL_TYPE : resolveDealTypeId(v, types);
    if (!key) return { filter: null, error: `Unknown deal_type "${v}". Valid values: ${types.map((t) => `${t.id} (${t.label})`).join(", ")}, or "${NO_DEAL_TYPE}".` };
    if (!out.includes(key)) out.push(key);
  }
  return { filter: out };
}

/** Every breakdown key in a fixed order: workspace Deal Types, then "(none)". */
export function dealTypeBreakdownKeys(types: DealTypeOption[]): Array<{ key: string; label: string }> {
  return [...types.map((t) => ({ key: t.id, label: t.label })), { key: NO_DEAL_TYPE, label: "No deal type" }];
}

export function describeDealType(scope: DealTypeScope) {
  return { deal_type: scope.filter, deal_type_match: scope.match, breakdown: scope.breakdown ? "deal_type" : null };
}

/** The signed-in user's workspace Deal Types (Settings → Deal Types), else the built-in defaults. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadWorkspaceDealTypes(sb: SupabaseClient<any, any, any>, userId: string): Promise<DealTypeOption[]> {
  const { data: member, error: memberErr } = await sb.from("company_members").select("company_id").eq("user_id", userId).limit(1);
  if (memberErr) throw new Error(memberErr.message);
  const companyId = (member as Array<{ company_id?: string }> | null)?.[0]?.company_id;
  if (!companyId) return DEFAULT_DEAL_TYPES;
  const { data, error } = await sb.from("company_settings").select("deal_types").eq("company_id", companyId).limit(1);
  if (error) throw new Error(error.message);
  return parseDealTypesFromJson((data as Array<{ deal_types?: unknown }> | null)?.[0]?.deal_types) ?? DEFAULT_DEAL_TYPES;
}

/** Valid Deal Type ids for each deal id (read in chunks of 200). Deals not returned have none. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchDealTypesByDealId(sb: SupabaseClient<any, any, any>, dealIds: string[], types: DealTypeOption[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ids = Array.from(new Set(dealIds.filter(Boolean)));
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("deals").select("id, deal_type").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const d of (data ?? []) as Array<{ id: string; deal_type: unknown }>) out.set(String(d.id), parseStoredDealTypes(d.deal_type, types));
  }
  return out;
}

/** Predicate over deal ids for one set of wanted keys. */
export function dealTypePredicate(byDeal: Map<string, string[]>, wanted: string[], match: DealTypeMatch) {
  return (dealId: string) => matchesDealType(byDeal.get(String(dealId)) ?? [], wanted, match);
}
