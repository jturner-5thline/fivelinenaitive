import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { NEW_TERM_COLUMNS, RATE_TYPES } from "@/lib/deals/termSheet";
import { checkPassReasonWrite, loadPassReasonOptions } from "../passReasonOptions";
import type { PassReasonOptionLike } from "@/lib/passReasons";

/**
 * Edits one funding source's row on a deal (deal_lenders) — never the
 * master_lenders directory. Status timestamps are set by the deal_lenders
 * status trigger like UI edits, unless explicit timestamps or
 * preserve_timestamps request verbatim writes.
 */
const fieldSchema = {
  notes: z.string().max(10_000).nullable().optional(),
  mode: z.enum(["replace", "append", "prepend"]).default("replace"),
  stage: z.string().trim().min(1).max(100).optional(),
  tracking_status: z.string().trim().min(1).max(100).optional(),
  tags: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  quote_amount: z.number().finite().nullable().optional(),
  quote_rate: z.number().finite().nullable().optional(),
  quote_term: z.string().max(200).nullable().optional(),
  pass_reason: z.string().max(2000).nullable().optional().describe("Pass Reason label(s) from list_field_options deal_lenders.pass_reason, comma-separated for several (a label containing commas is one value); null clears."),
  // Term sheet (see src/lib/deals/termSheet.ts). Percent fields are percentage points (11 = 11%).
  facility_type: z.string().trim().min(1).max(100).nullable().optional().describe("Term loan, Delayed-draw term loan, Revolver, ABL, AR facility, Factoring, CAPEX/equipment, MRR line, Revenue-based, Other"),
  tranches: z.string().max(500).nullable().optional(),
  rate_type: z.enum(RATE_TYPES).nullable().optional().describe("fixed: quote_rate is the fixed rate. floating: use rate_index + rate_spread; quote_rate may hold the current all-in rate."),
  rate_index: z.string().trim().min(1).max(100).nullable().optional().describe("Floating only, e.g. SOFR, Prime"),
  rate_spread: z.number().finite().min(0).max(1000).nullable().optional().describe("Floating only: spread over the index, in %"),
  interest_only_months: z.number().int().min(0).max(600).nullable().optional(),
  advance_rate: z.number().finite().min(0).max(1000).nullable().optional().describe("Advance rate in %"),
  origination_fee: z.number().finite().min(0).max(1000).nullable().optional().describe("Origination / closing fee, in %"),
  unused_line_fee: z.number().finite().min(0).max(1000).nullable().optional().describe("Unused line fee, in %"),
  exit_fee: z.number().finite().min(0).max(1000).nullable().optional().describe("Exit / success fee, in %"),
  prepayment_terms: z.string().max(500).nullable().optional(),
  personal_guarantee: z.boolean().nullable().optional(),
  covenants: z.string().max(2000).nullable().optional(),
  warrants: z.boolean().nullable().optional(),
  warrant_coverage: z.string().max(500).nullable().optional(),
  submitted_at: z.string().datetime({ offset: true }).nullable().optional(),
  approved_at: z.string().datetime({ offset: true }).nullable().optional(),
  passed_at: z.string().datetime({ offset: true }).nullable().optional(),
  declined_at: z.string().datetime({ offset: true }).nullable().optional(),
  excluded_at: z.string().datetime({ offset: true }).nullable().optional(),
  on_hold_at: z.string().datetime({ offset: true }).nullable().optional(),
  on_deck_at: z.string().datetime({ offset: true }).nullable().optional(),
  last_status_change_at: z.string().datetime({ offset: true }).nullable().optional(),
  selected_contact_id: z.string().uuid().nullable().optional(),
  preserve_timestamps: z.boolean().optional(),
};
const itemSchema = z.object({
  lender_id: z.string().uuid().optional(),
  deal_lender_id: z.string().uuid().optional(),
  ...fieldSchema,
});
type Item = z.infer<typeof itemSchema>;
export const TIMESTAMP_FIELDS = ["submitted_at", "approved_at", "passed_at", "declined_at", "excluded_at", "on_hold_at", "on_deck_at", "last_status_change_at"] as const;
const EDITABLE = ["stage", "tracking_status", "tags", "quote_amount", "quote_rate", "quote_term", "pass_reason", ...TIMESTAMP_FIELDS, "selected_contact_id", ...NEW_TERM_COLUMNS] as const;

/** Timestamps are written verbatim (no now() stamping) when preserve_timestamps is set or any timestamp is supplied. */
export function useRawTimestamps(item: Item): boolean {
  return item.preserve_timestamps === true || TIMESTAMP_FIELDS.some((k) => item[k] !== undefined);
}

export function combineNotes(existing: string | null | undefined, next: string | null, mode: Item["mode"]): string | null {
  if (mode === "replace" || next === null) return next;
  const old = (existing ?? "").trim();
  if (!old) return next;
  return mode === "append" ? `${old}\n\n${next}` : `${next}\n\n${old}`;
}

export function buildUpdates(row: Record<string, unknown>, item: Item): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  if (item.notes !== undefined) {
    const notes = combineNotes(row.notes as string | null, item.notes, item.mode ?? "replace");
    if (notes !== null && notes.length > 10_000) throw new Error("Resulting notes exceed 10,000 characters.");
    updates.notes = notes;
  }
  for (const key of EDITABLE) if (item[key] !== undefined) updates[key] = item[key];
  return updates;
}

export default defineTool({
  name: "update_deal_lender",
  title: "Update funding source on deal",
  description:
    "Edit one funding source's deal-specific row (notes, stage, tracking_status, tags, quote fields (quote_amount = facility amount, quote_rate, quote_term = maturity), term-sheet fields (facility_type, tranches, rate_type fixed|floating, rate_index, rate_spread, interest_only_months, advance_rate, origination_fee, unused_line_fee, exit_fee, prepayment_terms, personal_guarantee, covenants, warrants, warrant_coverage; percents as numbers, null clears; terms_updated_at is set automatically), pass_reason (label(s) from list_field_options deal_lenders.pass_reason, comma-separated; unknown labels are rejected with the valid list unless allow_new_options:true; null clears), status timestamps submitted_at/approved_at/passed_at/declined_at/excluded_at/on_hold_at/on_deck_at/last_status_change_at as ISO or null to clear, selected_contact_id = a lender_contacts id of that lender or null) without touching the master lender directory. preserve_timestamps:true stops a stage change from stamping now(). Target by deal_id + lender_id (master lender id) or deal_lender_id; or pass `updates` (up to 100). response_mode compact returns only lender_id, deal_lender_id, outcome, stage. Never creates rows.",
  inputSchema: {
    deal_id: z.string().uuid(),
    lender_id: z.string().uuid().optional(),
    deal_lender_id: z.string().uuid().optional(),
    ...fieldSchema,
    updates: z.array(itemSchema).min(1).max(100).optional(),
    allow_new_options: z.boolean().default(false).describe("Save pass_reason labels that are not in the Pass Reason pick list (see list_field_options deal_lenders.pass_reason)."),
    response_mode: z.enum(["full", "compact"]).default("full"),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (args, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const { deal_id, updates: bulk, response_mode, allow_new_options, ...single } = args;
    if (bulk && (single.lender_id || single.deal_lender_id)) {
      return errorResult("Provide either `updates` or a single lender_id/deal_lender_id, not both.");
    }
    const items: Item[] = bulk ?? [single as Item];
    const sb = supabaseForUser(ctx);
    const { data: deal, error: dealError } = await sb.from("deals")
      .select("id, company_id").eq("id", deal_id).maybeSingle();
    if (dealError || !deal?.company_id) {
      return errorResult(dealError?.message ?? "Deal not found, inaccessible, or missing company scope.");
    }

    // Pass reasons are checked against the same pick list the Funding Sources dropdown shows.
    let passReasonOptions: PassReasonOptionLike[] = [];
    if (items.some((i) => typeof i.pass_reason === "string")) {
      try {
        const { data: member } = await sb.from("company_members").select("company_id").eq("user_id", ctx.getUserId() ?? "").limit(1).maybeSingle();
        passReasonOptions = await loadPassReasonOptions(sb, ctx.getUserId(), (member?.company_id as string | undefined) ?? null);
      } catch (e) {
        return errorResult(`Could not read the Pass Reason pick list: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    const results = [];
    for (const item of items) {
      const target = item.deal_lender_id ?? item.lender_id ?? null;
      try {
        if (Boolean(item.lender_id) === Boolean(item.deal_lender_id)) {
          throw new Error("Provide exactly one of lender_id or deal_lender_id.");
        }
        let q = sb.from("deal_lenders").select("*").eq("deal_id", deal_id);
        q = item.deal_lender_id ? q.eq("id", item.deal_lender_id) : q.eq("master_lender_id", item.lender_id!);
        const { data: row, error: lookupError } = await q.maybeSingle();
        if (lookupError) throw new Error(lookupError.message);
        if (!row) throw new Error("This funding source is not on the deal (or is inaccessible). No row was created.");

        const changes = buildUpdates(row, item);
        if (Object.keys(changes).length === 0) throw new Error("No editable fields were provided.");
        if (typeof changes.pass_reason === "string") {
          const checked = checkPassReasonWrite(changes.pass_reason, passReasonOptions, allow_new_options === true);
          if (checked.error) throw new Error(checked.error);
          changes.pass_reason = checked.value;
        }

        // Preserve the prior note in history, matching the UI.
        const warnings: string[] = [];
        if ("notes" in changes && row.notes && String(row.notes).trim() && changes.notes !== row.notes) {
          const h = await sb.from("lender_notes_history").insert({ deal_lender_id: row.id, text: row.notes });
          if (h.error) warnings.push(`notes history failed: ${h.error.message}`);
        }

        const { data: updated, error: updateError } = await sb.rpc("mcp_update_deal_lender_row", {
          p_deal_id: deal_id, p_id: row.id, p_changes: changes as never, p_raw: useRawTimestamps(item),
        });
        if (updateError) throw new Error(updateError.message);
        if (!updated) throw new Error("Update was blocked (no permission to edit this funding source).");

        const before: Record<string, unknown> = {};
        for (const k of Object.keys(changes)) before[k] = row[k] ?? null;
        const meta = { lender_name: row.name, lender_id: row.id, master_lender_id: row.master_lender_id };
        const logs: [string, Record<string, unknown>][] = [
          ["deal_activity", { deal_id, user_id: ctx.getUserId(), source: "mcp", action_type: "lender_updated", before: { ...meta, ...before }, after: { ...meta, ...changes } }],
        ];
        if ("stage" in changes && row.stage !== changes.stage) {
          logs.push(["activity_logs", { deal_id, user_id: ctx.getUserId(), user_display_name: ctx.getUserEmail() ?? "Unknown User", activity_type: "lender_stage_change", description: `${row.name} stage changed from ${row.stage} to ${changes.stage}`, metadata: { lender_id: row.id, lender_name: row.name, from: row.stage, to: changes.stage } }]);
        }
        for (const [table, payload] of logs) {
          try {
            const r = await sb.from(table).insert(payload);
            if (r.error) warnings.push(`${table} logging failed: ${r.error.message}`);
          } catch (e) {
            warnings.push(`${table} logging failed: ${e instanceof Error ? e.message : "Unknown error"}`);
          }
        }
        results.push(response_mode === "compact"
          ? { lender_id: row.master_lender_id, deal_lender_id: row.id, outcome: "updated", stage: updated.stage }
          : { target, outcome: "updated", deal_lender: updated, ...(warnings.length ? { warnings } : {}) });
      } catch (error) {
        results.push({ target, outcome: "error", reason: error instanceof Error ? error.message : "Unknown error" } as Record<string, unknown>);
      }
    }
    if (!bulk) {
      const r = results[0];
      if (r.outcome === "error") return errorResult(String(r.reason ?? "Update failed"));
      return textResult(r, { result: r });
    }
    return textResult({ results }, { results });
  },
});
