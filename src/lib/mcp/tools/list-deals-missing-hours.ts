import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { currentWeekMonday, mondayOf, splitMissingHours } from "../dealHours";

type Deal = { id: string; company: string | null; stage: string | null; pre_signing_hours: number | null; post_signing_hours: number | null };

export default defineTool({
  name: "list_deals_missing_hours",
  title: "List deals missing hours for a week",
  description:
    "Deals still missing hours from the signed-in user for a week, using the same list as the Hours per Deal task: every open deal (not Closed Won / Closed Lost) in the workspace's Active Pipeline, excluding test deals, with no weekly entry from you that week. Also returns the deals you have already logged that week (pre/post-signing hours) and your weekly submission status. week is any date in the week (default: the current week).",
  inputSchema: {
    week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Any date in the week; default is the current week."),
    company_id: z.string().uuid().optional().describe("Workspace id; default is every workspace you belong to."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ week, company_id }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const uid = ctx.getUserId?.();
    if (!uid) return errorResult("Not authenticated");
    let monday: string;
    try {
      monday = week ? mondayOf(week) : currentWeekMonday();
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : "Invalid week");
    }
    const sb = supabaseForUser(ctx);
    let mq = sb.from("company_members").select("company_id").eq("user_id", uid);
    if (company_id) mq = mq.eq("company_id", company_id);
    const { data: memberships, error: mErr } = await mq;
    if (mErr) return errorResult(mErr.message);
    const companyIds = Array.from(new Set(((memberships ?? []) as Array<{ company_id: string }>).map((m) => m.company_id)));
    if (!companyIds.length) return errorResult("Workspace not found or access denied");

    const workspaces = [];
    for (const cid of companyIds) {
      const { data: pipe } = await sb.from("deal_pipelines").select("id, name").eq("company_id", cid).eq("is_default", true).maybeSingle();
      const deals: Deal[] = [];
      for (let offset = 0; ; offset += 1000) {
        let q = sb
          .from("deals")
          .select("id, company, stage, pre_signing_hours, post_signing_hours")
          .eq("company_id", cid)
          .not("stage", "in", '("closed-won","closed-lost")')
          .order("company")
          .range(offset, offset + 999);
        if (pipe?.id) q = q.eq("pipeline_id", pipe.id);
        const { data, error } = await q;
        if (error) return errorResult(error.message);
        deals.push(...((data ?? []) as Deal[]));
        if ((data ?? []).length < 1000) break;
      }
      const entries: Array<{ deal_id: string; phase: string; hours: number }> = [];
      const ids = deals.map((d) => d.id);
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await sb
          .from("weekly_time_entries")
          .select("deal_id, phase, hours")
          .eq("user_id", uid)
          .eq("week_start_date", monday)
          .in("deal_id", ids.slice(i, i + 200));
        if (error) return errorResult(error.message);
        entries.push(...((data ?? []) as typeof entries));
      }
      const { missing, logged } = splitMissingHours(deals, entries);
      workspaces.push({
        company_id: cid,
        active_pipeline: pipe?.name ?? null,
        open_deals: missing.length + logged.length,
        missing_count: missing.length,
        missing: missing.map((d) => ({ deal_id: d.id, company: d.company, stage: d.stage })),
        logged: logged.map((d) => ({ deal_id: d.id, company: d.company, stage: d.stage, ...d.hours })),
      });
    }
    const { data: submission } = await sb
      .from("weekly_hours_tasks")
      .select("status, deals_submitted, total_deals, completed_at")
      .eq("user_id", uid)
      .eq("week_start_date", monday)
      .maybeSingle();
    return textResult(
      { week_start_date: monday, submission: submission ?? null, workspaces },
      { missing_count: workspaces.reduce((s, w) => s + w.missing_count, 0) },
    );
  },
});
