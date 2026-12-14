import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult, assertDealAccess } from "../supabase";
import { computeDealHoursFees } from "../dealHoursFees";
import { harvestNameMatches } from "../dealHours";
import { WORKSPACE_ID } from "../workforceMetrics";

type Entry = { id: string; user_id: string; week_start_date: string; phase: string; hours: number; source: string; created_at: string; updated_at: string };
type HarvestRow = { harvest_id: number; spent_date: string; hours: number; billable: boolean; client_name: string | null; project_name: string | null; task_name: string | null; user_name: string | null; notes: string | null };

export default defineTool({
  name: "get_deal_hours",
  title: "Get all hours for a deal",
  description:
    "Everything about hours on one deal: every weekly entry (id, week_start_date = Monday of the week, phase pre_signing/post_signing, user, hours, source, updated_at), the deal's stored pre-signing, post-signing and total hours, whether those stored totals match the logged entries, revenue per hour (agreement total fee ÷ total hours, as in the Hours & Fees widget), time logged on the deal's tasks, and Harvest entries whose client or project name matches the deal name. Weekly entries have no notes field. Harvest is read-only and has no deal link, so its matches are by name only and are never part of the deal's totals.",
  inputSchema: {
    deal_id: z.string().uuid(),
    include_harvest: z.boolean().default(true).describe("Include name-matched Harvest entries (5th Line workspace only)."),
    harvest_limit: z.number().int().min(1).max(2000).default(500),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ deal_id, include_harvest, harvest_limit }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);
    const denied = await assertDealAccess(sb, ctx, deal_id, "get_deal_hours");
    if (denied) return denied;

    const { data: deal, error: dealErr } = await sb
      .from("deals")
      .select("id, company, company_id, stage, status, value, total_fee, retainer_fee, milestone_fee, success_fee_percent, success_fee_minimum, pre_signing_hours, post_signing_hours, deal_class, dd_expected_price, dd_credit_bid")
      .eq("id", deal_id)
      .maybeSingle();
    if (dealErr || !deal) return errorResult(dealErr?.message ?? "Deal not found or access denied");

    const entries: Entry[] = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await sb
        .from("weekly_time_entries")
        .select("id, user_id, week_start_date, phase, hours, source, created_at, updated_at")
        .eq("deal_id", deal_id)
        .order("week_start_date", { ascending: true })
        .order("id", { ascending: true })
        .range(offset, offset + 999);
      if (error) return errorResult(error.message);
      entries.push(...((data ?? []) as Entry[]));
      if ((data ?? []).length < 1000) break;
    }

    const { data: tasks, error: taskErr } = await sb.from("tasks").select("id, title, status").eq("deal_id", deal_id).limit(1000);
    if (taskErr) return errorResult(taskErr.message);
    const taskRows = (tasks ?? []) as Array<{ id: string; title: string | null; status: string | null }>;
    const taskTime: Array<{ id: string; task_id: string; user_id: string; duration_minutes: number; description: string | null; logged_date: string; created_at: string }> = [];
    for (let i = 0; i < taskRows.length; i += 200) {
      const { data, error } = await sb
        .from("task_time_entries")
        .select("id, task_id, user_id, duration_minutes, description, logged_date, created_at")
        .in("task_id", taskRows.slice(i, i + 200).map((t) => t.id))
        .order("logged_date", { ascending: true });
      if (error) return errorResult(error.message);
      taskTime.push(...((data ?? []) as typeof taskTime));
    }

    const userIds = Array.from(new Set([...entries.map((e) => e.user_id), ...taskTime.map((t) => t.user_id)]));
    const names = new Map<string, string>();
    if (userIds.length) {
      const { data } = await sb.from("profiles").select("user_id, display_name, first_name, last_name").in("user_id", userIds);
      for (const p of (data ?? []) as Array<{ user_id: string; display_name: string | null; first_name: string | null; last_name: string | null }>) {
        names.set(p.user_id, p.display_name || `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim());
      }
    }
    const caller = ctx.getUserId?.() ?? null;

    const sum = (phase: string) => entries.filter((e) => e.phase === phase).reduce((s, e) => s + (Number(e.hours) || 0), 0);
    const logged = { pre_signing_hours: sum("pre_signing"), post_signing_hours: sum("post_signing") };
    const fees = computeDealHoursFees(deal as Parameters<typeof computeDealHoursFees>[0]);
    const totalsMatch = fees.pre_signing_hours === logged.pre_signing_hours && fees.post_signing_hours === logged.post_signing_hours;

    let harvest: Record<string, unknown> = { included: false };
    if (include_harvest && deal.company_id === WORKSPACE_ID && deal.company) {
      const { data: state } = await sb.from("harvest_sync_state").select("active_run, last_synced_at, sync_through").eq("company_id", WORKSPACE_ID).maybeSingle();
      if (!state?.active_run) {
        harvest = { included: true, entries: [], note: "No completed Harvest sync is available." };
      } else {
        const found = new Map<number, HarvestRow>();
        const word = deal.company.trim().split(/\s+/)[0].replace(/[%_,()]/g, "");
        if (word.length >= 3) {
          for (const column of ["client_name", "project_name"] as const) {
            for (let offset = 0; offset < 5000; offset += 1000) {
              const { data, error } = await sb
                .from("harvest_time_entries")
                .select("harvest_id, spent_date, hours, billable, client_name, project_name, task_name, user_name, notes")
                .eq("company_id", WORKSPACE_ID)
                .eq("sync_run", state.active_run)
                .ilike(column, `%${word}%`)
                .order("harvest_id")
                .range(offset, offset + 999);
              if (error) return errorResult(error.message);
              for (const row of (data ?? []) as HarvestRow[]) {
                if (harvestNameMatches(deal.company, row.client_name, row.project_name)) found.set(row.harvest_id, row);
              }
              if ((data ?? []).length < 1000) break;
            }
          }
        }
        const rows = Array.from(found.values()).sort((a, b) => a.spent_date.localeCompare(b.spent_date));
        harvest = {
          included: true,
          match_basis: "Harvest client or project name equals or contains the deal name; Harvest has no deal link, so treat these as likely matches.",
          last_synced_at: state.last_synced_at,
          sync_through: state.sync_through,
          matched_entries: rows.length,
          total_hours: rows.reduce((s, r) => s + (Number(r.hours) || 0), 0),
          billable_hours: rows.filter((r) => r.billable).reduce((s, r) => s + (Number(r.hours) || 0), 0),
          entries: rows.slice(0, harvest_limit),
          truncated: rows.length > harvest_limit,
        };
      }
    } else if (include_harvest) {
      harvest = { included: false, note: "Harvest data exists only for the 5th Line workspace." };
    }

    const titles = new Map(taskRows.map((t) => [t.id, t.title]));
    const payload = {
      deal: { deal_id: deal.id, company: deal.company, stage: deal.stage, status: deal.status },
      totals: {
        stored: { pre_signing_hours: fees.pre_signing_hours, post_signing_hours: fees.post_signing_hours, total_hours: fees.total_hours },
        logged_entries: { ...logged, total_hours: logged.pre_signing_hours + logged.post_signing_hours },
        stored_matches_logged: totalsMatch,
        ...(totalsMatch ? {} : { note: "Stored totals differ from the sum of logged weekly entries (older totals were entered before weekly logging). Saving any weekly entry on this deal replaces the stored totals with the sum of entries." }),
      },
      fees: { total_fee: fees.total_fee, retainer_fee: fees.retainer_fee, milestone_fee: fees.milestone_fee, closing_fee: fees.closing_fee, revenue_per_hour: fees.revenue_per_hour, missing_fee_information: fees.missing_fee_information },
      weekly_entries: entries.map((e) => ({ ...e, hours: Number(e.hours), user_name: names.get(e.user_id) ?? null, editable_by_you: caller === e.user_id })),
      task_time: {
        total_minutes: taskTime.reduce((s, t) => s + t.duration_minutes, 0),
        note: "Task time is tracked separately and is not part of the deal's hour totals.",
        entries: taskTime.map((t) => ({ ...t, task_title: titles.get(t.task_id) ?? null, user_name: names.get(t.user_id) ?? null, deletable_by_you: caller === t.user_id })),
      },
      harvest,
    };
    return textResult(payload, { deal_id, weekly_entries: entries.length, task_time_entries: taskTime.length });
  },
});
