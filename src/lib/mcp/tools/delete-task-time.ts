import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { rowOrNull } from "../dealHours";

export default defineTool({
  name: "delete_task_time",
  title: "Delete a task time entry",
  description:
    "Delete one of the signed-in user's own task time entries by id (from get_deal_hours or get_task). Other people's entries cannot be deleted. Defaults to dry_run=true (preview only); to delete, pass dry_run=false AND confirm=true. The removed entry is kept in the deal's activity and audit history when the task belongs to a deal.",
  inputSchema: {
    entry_id: z.string().uuid(),
    dry_run: z.boolean().default(true),
    confirm: z.boolean().optional().describe("Must be true to delete (with dry_run=false)."),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  handler: async ({ entry_id, dry_run, confirm, idempotency_key }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    if (!dry_run && confirm !== true) return errorResult("Deleting task time requires confirm=true. Nothing was deleted.");
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_write_task_time", {
      p_action: "delete",
      p_task_id: null,
      p_entry_id: entry_id,
      p_payload: {},
      p_dry_run: dry_run,
      p_idempotency_key: idempotency_key ?? null,
    });
    if (error) return errorResult(error.message);
    const r = (data ?? {}) as Record<string, unknown>;
    return textResult({ ...r, before: rowOrNull(r.before), after: rowOrNull(r.after) }, { dry_run: Boolean(r.dry_run) });
  },
});
