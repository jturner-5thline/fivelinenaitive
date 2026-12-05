import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { HOURS_PHASES, toHoursRpcEntries, rowOrNull } from "../dealHours";

type RpcResult = { entries?: Array<Record<string, unknown>> } & Record<string, unknown>;

/** Shared by write_deal_hours and delete_deal_hours. */
export function presentHoursResult(result: RpcResult) {
  return {
    ...result,
    entries: (result.entries ?? []).map((e) => ({ ...e, before: rowOrNull(e.before), after: rowOrNull(e.after) })),
  };
}

export default defineTool({
  name: "write_deal_hours",
  title: "Add or edit weekly deal hours",
  description:
    "Create or edit the signed-in user's own weekly hours entries, across several deals and weeks in one all-or-nothing batch (max 100). There is one entry per deal, week, phase and user. For each item give deal_id, date (any day in the week; stored as that week's Monday), phase and hours with mode \"set\" (default: the week's hours become this value, like Hours per Deal; 0 removes the entry) or \"add\" (adds to what is already logged, like Log Hours); or give entry_id with new hours and/or date to edit an existing entry. You cannot change another person's hours. Defaults to dry_run=true, which returns the exact preview and saves nothing; pass dry_run=false to save. Saving updates the deal's pre/post-signing totals and your weekly submission progress, and records old and new values in the deal's activity and audit history. If a deal's stored totals differ from its logged entries the save is refused until acknowledge_total_mismatch=true, because saving replaces those stored totals. Pass idempotency_key so a retry is not applied twice.",
  inputSchema: {
    entries: z
      .array(
        z.object({
          entry_id: z.string().uuid().optional().describe("Existing entry to edit (from get_deal_hours)."),
          deal_id: z.string().uuid().optional(),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Any date in the week; saved as that week's Monday."),
          phase: z.enum(HOURS_PHASES).optional(),
          hours: z.number().min(0).max(168).optional(),
          mode: z.enum(["set", "add"]).optional().describe("set (default) replaces the week's hours; add increases them."),
        }).strict(),
      )
      .min(1)
      .max(100),
    dry_run: z.boolean().default(true),
    acknowledge_total_mismatch: z.boolean().default(false),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async ({ entries, dry_run, acknowledge_total_mismatch, idempotency_key }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    let rpcEntries;
    try {
      rpcEntries = toHoursRpcEntries(entries);
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : "Invalid entries");
    }
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_write_deal_hours", {
      p_entries: rpcEntries,
      p_dry_run: dry_run,
      p_idempotency_key: idempotency_key ?? null,
      p_allow_total_mismatch: acknowledge_total_mismatch,
    });
    if (error) {
      console.error("[write_deal_hours] error", { user_id: ctx.getUserId?.(), message: error.message });
      return errorResult(error.message);
    }
    const result = presentHoursResult((data ?? {}) as RpcResult);
    return textResult(result, { dry_run: Boolean((result as { dry_run?: boolean }).dry_run) });
  },
});
