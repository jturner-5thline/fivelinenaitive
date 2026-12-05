import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { rowOrNull } from "../dealHours";

export default defineTool({
  name: "log_task_time",
  title: "Log time on a task",
  description:
    "Log time against a task for the signed-in user (same as the task's Log time action): duration_minutes, optional description and logged_date (default today). Defaults to dry_run=true (preview only); pass dry_run=false to save. Task time entries cannot be edited in the app, so to correct one, delete it with delete_task_time and log it again. Task time is separate from weekly deal hours and does not change a deal's hour totals. When the task belongs to a deal the change is recorded in that deal's activity and audit history. Pass idempotency_key so a retry does not log the time twice.",
  inputSchema: {
    task_id: z.string().uuid(),
    duration_minutes: z.number().int().min(1).max(1440),
    description: z.string().trim().max(2000).optional(),
    logged_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    dry_run: z.boolean().default(true),
    idempotency_key: z.string().trim().min(8).max(200).optional(),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async ({ task_id, duration_minutes, description, logged_date, dry_run, idempotency_key }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_write_task_time", {
      p_action: "log",
      p_task_id: task_id,
      p_entry_id: null,
      p_payload: { duration_minutes, description: description ?? null, logged_date: logged_date ?? null },
      p_dry_run: dry_run,
      p_idempotency_key: idempotency_key ?? null,
    });
    if (error) return errorResult(error.message);
    const r = (data ?? {}) as Record<string, unknown>;
    return textResult({ ...r, before: rowOrNull(r.before), after: rowOrNull(r.after) }, { dry_run: Boolean(r.dry_run) });
  },
});
