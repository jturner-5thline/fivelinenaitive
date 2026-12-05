import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { mondayOf } from "../dealHours";

export default defineTool({
  name: "update_weekly_hours_submission",
  title: "Update a weekly hours submission",
  description:
    "Update the signed-in user's own weekly hours submission for a week. action \"complete\" marks the week complete exactly as the app's Mark Week Complete does: status completed, completed_at now, and all of your unread weekly-hours reminders marked read (including other weeks'). \"refresh_progress\" recounts deals_submitted as the number of distinct deals you have hours on that week. \"reopen\" clears the completed date (the app has no reopen button; this exists to undo a mistaken completion). Defaults to dry_run=true (preview only); pass dry_run=false to save. Fails if no submission exists for that week.",
  inputSchema: {
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Any date in the week."),
    action: z.enum(["complete", "refresh_progress", "reopen"]),
    dry_run: z.boolean().default(true),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ week, action, dry_run }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    let monday: string;
    try {
      monday = mondayOf(week);
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : "Invalid week");
    }
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_update_weekly_hours_submission", { p_week: monday, p_action: action, p_dry_run: dry_run });
    if (error) return errorResult(error.message);
    return textResult(data ?? {}, { dry_run });
  },
});
