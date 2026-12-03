/**
 * Funding-source pass reasons for the MCP connector. The option list is resolved
 * by the same function the app's dropdown uses (src/lib/passReasons.ts), from the
 * workspace's saved lender-stage settings.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkPassReasonLabels, resolvePassReasonOptions, type PassReasonOptionLike } from "../passReasons";

export const PASS_REASON_FIELD_KEY = "deal_lenders.pass_reason";

/** Reads the caller's pass-reason pick list: the workspace's saved list, else their personal one, else the defaults. */
export async function loadPassReasonOptions(
  sb: SupabaseClient, userId: string | null | undefined, companyId: string | null | undefined,
): Promise<PassReasonOptionLike[]> {
  let saved: unknown = null;
  if (companyId) {
    const { data, error } = await sb.from("lender_stage_configs").select("pass_reasons")
      .eq("company_id", companyId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    saved = data?.pass_reasons ?? null;
  }
  if (!Array.isArray(saved) && userId) {
    const { data, error } = await sb.from("lender_stage_configs").select("pass_reasons")
      .eq("user_id", userId).is("company_id", null).order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    saved = data?.pass_reasons ?? null;
  }
  const rows = Array.isArray(saved)
    ? (saved as Array<Record<string, unknown>>)
        .filter((r) => r && typeof r.label === "string" && r.label.trim())
        .map((r) => ({ id: String(r.id ?? r.label), label: String(r.label).trim() }))
    : null;
  return resolvePassReasonOptions(rows);
}

/** Value to save for a pass_reason write, or the error to return when a label is not in the pick list. */
export function checkPassReasonWrite(
  raw: string, options: PassReasonOptionLike[], allowNewOptions: boolean,
): { value: string | null; error?: string } {
  const { value, unknown } = checkPassReasonLabels(raw, options);
  if (unknown.length && !allowNewOptions) {
    return {
      value,
      error: `Unknown pass reason label(s): ${unknown.map((u) => `"${u}"`).join("; ")}. Nothing was saved. Valid options (separate several with ", "): ${options.map((o) => `"${o.label}"`).join("; ")}. Use list_field_options (${PASS_REASON_FIELD_KEY}) to read the list, or pass allow_new_options: true to save the label anyway.`,
    };
  }
  return { value };
}
