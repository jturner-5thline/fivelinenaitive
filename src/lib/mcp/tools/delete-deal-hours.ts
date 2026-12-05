import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { presentHoursResult } from "./write-deal-hours";

export default defineTool({
  name: "delete_deal_hours",
  title: "Delete weekly deal hours entries",
  description:
    "Delete the signed-in user's own weekly hours entries by id (from get_deal_hours), up to 100 in one all-or-nothing call. Other people's entries cannot be deleted. Defaults to dry_run=true (preview only); to delete, pass dry_run=false AND confirm=true. The deal's totals are recalculated and each removed entry is kept in the deal's activity and audit history. Refused until acknowledge_total_mismatch=true when a deal's stored totals differ from its logged entries.",
  inputSchema: {
    entry_ids: z.array(z.string().uuid()).min(1).max(100),
    dry_run: z.boolean().default(true),
    confirm: z.boolean().optional().describe("Must be true to delete (with dry_run=false)."),
    acknowledge_total_mismatch: z.boolean().default(false),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  handler: async ({ entry_ids, dry_run, confirm, acknowledge_total_mismatch, idempotency_key }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    if (!dry_run && confirm !== true) return errorResult("Deleting hours requires confirm=true. Nothing was deleted.");
    const ids = Array.from(new Set(entry_ids));
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_write_deal_hours", {
      p_entries: ids.map((entry_id) => ({ op: "delete", entry_id })),
      p_dry_run: dry_run,
      p_idempotency_key: idempotency_key ?? null,
      p_allow_total_mismatch: acknowledge_total_mismatch,
    });
    if (error) {
      console.error("[delete_deal_hours] error", { user_id: ctx.getUserId?.(), message: error.message });
      return errorResult(error.message);
    }
    const result = presentHoursResult((data ?? {}) as Parameters<typeof presentHoursResult>[0]);
    return textResult(result, { dry_run: Boolean((result as { dry_run?: boolean }).dry_run) });
  },
});
