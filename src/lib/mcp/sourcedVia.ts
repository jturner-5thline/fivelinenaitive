/**
 * Read-only "Sourced Via" filtering shared by list_deals, get_pipeline_metrics
 * and get_dashboard_tile_values (Debt Advisory deal tiles). Matching is
 * case-insensitive and ignores surrounding whitespace; "(none)" matches deals
 * with no Sourced Via tag. Never writes.
 */
import { z } from "zod";
import type { AnySb, StageRow } from "../dashboardTiles/debtStageEntry";

export const NO_SOURCE = "(none)";

export type SourcedViaMatch = "exact" | "starts_with";
export interface SourcedViaFilter { values: string[]; match: SourcedViaMatch }

/** Tag values are plain labels; this keeps them safe inside PostgREST filters. */
const SAFE_TAG = /^[A-Za-z0-9 &/'.()+-]+$/;

export const sourcedViaInput = z
  .union([z.string().trim().min(1).max(80), z.array(z.string().trim().min(1).max(80)).min(1).max(20)])
  .optional()
  .describe('Filter by the deal\'s "Sourced Via" tag, e.g. "Inbound", or a list such as ["Inbound","Referral"]. Case-insensitive. Use "(none)" for deals with no tag.');

export const sourcedViaMatchInput = z
  .enum(["exact", "starts_with"])
  .default("exact")
  .describe('"exact" (default) matches the whole tag; "starts_with" also matches variants such as "Referral - Service Provider" for "Referral".');

/** Normalize tool input into a filter (null = no filter), or an error message for unsafe values. */
export function parseSourcedVia(input: string | string[] | undefined, match: SourcedViaMatch = "exact"): { filter: SourcedViaFilter | null; error?: string } {
  if (input == null) return { filter: null };
  const values = (Array.isArray(input) ? input : [input]).map((v) => v.trim()).filter(Boolean);
  if (values.length === 0) return { filter: null };
  const bad = values.find((v) => v !== NO_SOURCE && !SAFE_TAG.test(v));
  if (bad) return { filter: null, error: `sourced_via value "${bad}" contains unsupported characters.` };
  return { filter: { values, match } };
}

export function matchesSourcedVia(value: string | null | undefined, filter: SourcedViaFilter | null): boolean {
  if (!filter) return true;
  const v = String(value ?? "").trim().toLowerCase();
  return filter.values.some((want) => {
    if (want === NO_SOURCE) return v === "";
    const w = want.toLowerCase();
    return filter.match === "starts_with" ? v.startsWith(w) : v === w;
  });
}

/** PostgREST `or` expression for the filter (ilike without wildcards = case-insensitive exact). */
export function sourcedViaOrExpression(filter: SourcedViaFilter): string {
  const parts: string[] = [];
  for (const want of filter.values) {
    if (want === NO_SOURCE) { parts.push("sourced_via.is.null", "sourced_via.eq."); continue; }
    const quoted = `"${want}${filter.match === "starts_with" ? "*" : ""}"`;
    parts.push(`sourced_via.ilike.${quoted}`);
  }
  return parts.join(",");
}

export function describeSourcedVia(filter: SourcedViaFilter) {
  return { values: filter.values, match: filter.match };
}

/** sourced_via for each deal id (read in chunks of 200). */
export async function fetchSourcedViaByDealId(sb: AnySb, dealIds: string[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const ids = Array.from(new Set(dealIds.filter(Boolean)));
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from("deals").select("id, sourced_via").in("id", ids.slice(i, i + 200));
    if (error) throw error;
    for (const d of (data ?? []) as StageRow[]) out.set(String(d.id), (d.sourced_via as string | null) ?? null);
  }
  return out;
}

/** Keep only stage-entry rows whose deal matches the filter (before per-company collapse). */
export function filterRowsBySourcedVia(rows: StageRow[], sources: Map<string, string | null>, filter: SourcedViaFilter | null): StageRow[] {
  if (!filter) return rows;
  return rows.filter((r) => matchesSourcedVia(sources.get(String(r.deal_id)) ?? null, filter));
}
