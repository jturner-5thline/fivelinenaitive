import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { mondayOf } from "../dealHours";

export default defineTool({
  name: "get_weekly_hours_submission",
  title: "Get weekly hours submissions",
  description:
    "The signed-in user's weekly hours submissions: status (open, in_progress, completed), deals_submitted, total_deals and completed_at per week. Pass week (any date in the week) for one week, which also returns how many distinct deals you actually have hours on that week; omit it for your most recent weeks. Submissions are created by the weekly reminder, so a week without one returns none. Only your own submissions are visible.",
  inputSchema: {
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Any date in the week."),
    limit: z.number().int().min(1).max(104).default(12),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ week, limit }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const uid = ctx.getUserId?.();
    if (!uid) return errorResult("Not authenticated");
    const sb = supabaseForUser(ctx);
    let monday: string | undefined;
    try {
      monday = week ? mondayOf(week) : undefined;
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : "Invalid week");
    }
    let q = sb
      .from("weekly_hours_tasks")
      .select("id, week_start_date, status, deals_submitted, total_deals, completed_at, created_at, updated_at")
      .eq("user_id", uid)
      .order("week_start_date", { ascending: false })
      .limit(limit);
    if (monday) q = q.eq("week_start_date", monday);
    const { data, error } = await q;
    if (error) return errorResult(error.message);
    let dealsWithHours: number | undefined;
    if (monday) {
      const { data: entries, error: eErr } = await sb.from("weekly_time_entries").select("deal_id").eq("user_id", uid).eq("week_start_date", monday);
      if (eErr) return errorResult(eErr.message);
      dealsWithHours = new Set(((entries ?? []) as Array<{ deal_id: string }>).map((e) => e.deal_id)).size;
    }
    return textResult(
      { ...(monday ? { week_start_date: monday, deals_with_hours_this_week: dealsWithHours } : {}), submissions: data ?? [] },
      { count: (data ?? []).length },
    );
  },
});
