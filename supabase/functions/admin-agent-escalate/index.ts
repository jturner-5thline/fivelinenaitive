// deno-lint-ignore-file no-explicit-any
/**
 * Deal Admin · daily weekday nudge and escalation pass.
 *
 * For every workspace with the Deal Admin agent on:
 *  1. Sends each activated Deal Manager ONE advisory in-app digest of
 *     overdue tasks on their deals and approval cards pending more than
 *     2 business days, and records one nudge row per item.
 *  2. Gives account admins (workspace owners/admins) visibility of items
 *     that had 3 nudges with no action, or that are high-risk or urgent.
 *     The item is never reassigned or re-prioritised, and admins who are
 *     that item's Deal Manager are skipped.
 *
 * In-app only: no email, Slack or other outbound message is sent here.
 * Nothing is written unless the workspace switch
 * `admin_agent_settings.nudges_enabled` is on (or an admin explicitly
 * passes `allow_when_disabled` for a scoped test) — otherwise the run is
 * a dry run that only reports what it would do.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { requireInternal } from "../_shared/requestAuth.ts";
import { businessDaysBetween } from "../_shared/businessDays.ts";
import {
  ESCALATION_TRIGGER_KEY,
  NUDGE_TRIGGER_KEY,
  adminDigest,
  adminsToNotify,
  approvalFlags,
  approvalState,
  escalationReason,
  groupByManager,
  isApprovalWaitingTooLong,
  isExcludedDeal,
  isTaskOverdue,
  isTaskUrgent,
  managerDigest,
  resolveDealManager,
  taskState,
  type EscalationReason,
  type MemberName,
  type NudgeItem,
} from "../_shared/dealAdminNudges.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const Body = z.object({
  dry_run: z.boolean().optional(),
  company_id: z.string().uuid().optional(),
  only_manager_user_id: z.string().uuid().optional(),
  allow_when_disabled: z.boolean().optional(),
  force_day: z.boolean().optional(),
}).strict();

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function etYmd(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

function isBusinessDayYmd(ymd: string): boolean {
  const today = new Date(`${ymd}T12:00:00`);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  return businessDaysBetween(yesterday, today) === 1;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function readAll(build: (from: number, to: number) => any): Promise<any[]> {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const auth = await requireInternal(req, corsHeaders, { allowAdmin: true });
  if (!auth.ok) return auth.response;

  let raw: unknown = {};
  try {
    const text = await req.text();
    raw = text ? JSON.parse(text) : {};
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }
  const parsed = Body.safeParse(raw ?? {});
  if (!parsed.success) return json({ ok: false, errors: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const now = new Date();
  const today = etYmd(now);
  if (!body.force_day && !isBusinessDayYmd(today)) {
    return json({ ok: true, ran_at: now.toISOString(), skipped: "not_a_business_day" });
  }

  let settingsQ = supabase.from("admin_agent_settings").select("company_id, enabled, nudges_enabled").eq("enabled", true);
  if (body.company_id) settingsQ = settingsQ.eq("company_id", body.company_id);
  const { data: settings, error: setErr } = await settingsQ;
  if (setErr) return json({ ok: false, error: setErr.message }, 500);

  const companies: any[] = [];
  for (const s of (settings ?? []) as any[]) {
    const companyId = s.company_id as string;
    const live = body.dry_run !== true && (s.nudges_enabled === true || body.allow_when_disabled === true);
    const report: any = {
      company_id: companyId,
      mode: live ? "live" : "dry_run",
      nudges_enabled: s.nudges_enabled === true,
      managers: [],
      escalations: [],
      nudges_recorded: 0,
      notices_sent: 0,
      errors: [] as string[],
    };
    companies.push(report);
    try {
      // People: real workspace members only (sign-in IDs).
      const { data: memberRows, error: memErr } = await supabase
        .from("company_members").select("user_id, role").eq("company_id", companyId);
      if (memErr) throw new Error(memErr.message);
      const memberIds = (memberRows ?? []).map((m: any) => m.user_id as string);
      if (memberIds.length === 0) continue;
      const adminIds = (memberRows ?? [])
        .filter((m: any) => m.role === "owner" || m.role === "admin")
        .map((m: any) => m.user_id as string);

      const { data: profs, error: profErr } = await supabase
        .from("profiles").select("user_id, display_name, full_name, first_name, last_name").in("user_id", memberIds);
      if (profErr) throw new Error(profErr.message);
      const nameById = new Map<string, string>();
      const members: MemberName[] = memberIds.map((id) => {
        const p: any = (profs ?? []).find((x: any) => x.user_id === id) ?? {};
        const names = [p.display_name, p.full_name, [p.first_name, p.last_name].filter(Boolean).join(" ")]
          .filter((n) => typeof n === "string" && n.trim()) as string[];
        nameById.set(id, names[0] ?? id);
        return { user_id: id, names };
      });

      const { data: actRows, error: actErr } = await supabase
        .from("admin_agent_user_overrides").select("user_id").eq("company_id", companyId).eq("is_activated", true);
      if (actErr) throw new Error(actErr.message);
      const activated = new Set(
        (actRows ?? []).map((r: any) => r.user_id as string).filter((id) => memberIds.includes(id)),
      );

      // Deals and their Deal Manager.
      const deals = await readAll((from, to) =>
        supabase.from("deals").select("id, company, status, stage, manager, deal_owner_user_id")
          .eq("company_id", companyId).order("id").range(from, to));
      const dealInfo = new Map<string, { name: string; manager: string }>();
      for (const d of deals) {
        if (isExcludedDeal(d)) continue;
        const mgr = resolveDealManager(d, members);
        if (!mgr || !activated.has(mgr)) continue;
        if (body.only_manager_user_id && mgr !== body.only_manager_user_id) continue;
        dealInfo.set(d.id, { name: d.company ?? "Deal", manager: mgr });
      }
      if (dealInfo.size === 0) continue;
      const dealIds = Array.from(dealInfo.keys());

      const items: NudgeItem[] = [];
      for (const ids of chunk(dealIds, 150)) {
        const tasks = await readAll((from, to) =>
          supabase.from("tasks").select("id, deal_id, title, status, due_date, assigned_to, priority, archived_at, completed_at")
            .in("deal_id", ids).lt("due_date", today).is("archived_at", null).order("id").range(from, to));
        for (const t of tasks) {
          if (!isTaskOverdue(t, today)) continue;
          const d = dealInfo.get(t.deal_id)!;
          items.push({
            item_type: "task", item_id: t.id, deal_id: t.deal_id, deal_name: d.name,
            title: t.title ?? "Task", manager_user_id: d.manager, state: taskState(t),
            urgent: isTaskUrgent(t), high_risk: false,
          });
        }
        const cards = await readAll((from, to) =>
          supabase.from("ai_action_queue")
            .select("id, deal_id, title, status, created_at, assigned_to, priority, risk_level, edited_before_approval, more_context_requested_at, reassigned_from")
            .in("deal_id", ids).eq("status", "pending").order("id").range(from, to));
        for (const c of cards) {
          if (!isApprovalWaitingTooLong(c, now)) continue;
          const d = dealInfo.get(c.deal_id)!;
          items.push({
            item_type: "approval", item_id: c.id, deal_id: c.deal_id, deal_name: d.name,
            title: c.title ?? "Approval", manager_user_id: d.manager, state: approvalState(c),
            ...approvalFlags(c),
          });
        }
      }
      if (items.length === 0) continue;

      // History for these items.
      const itemIds = items.map((i) => i.item_id);
      const priorInState = new Map<string, number>();
      const nudgedToday = new Set<string>();
      const escalated = new Set<string>();
      const stateById = new Map(items.map((i) => [i.item_id, i.state]));
      for (const ids of chunk(itemIds, 150)) {
        const nudges = await readAll((from, to) =>
          supabase.from("deal_admin_nudges").select("id, item_id, nudge_date, item_state")
            .in("item_id", ids).order("id").range(from, to));
        for (const n of nudges) {
          if (n.nudge_date === today) nudgedToday.add(n.item_id);
          else if (n.item_state === stateById.get(n.item_id)) {
            priorInState.set(n.item_id, (priorInState.get(n.item_id) ?? 0) + 1);
          }
        }
        const esc = await readAll((from, to) =>
          supabase.from("deal_admin_escalations").select("id, item_id").in("item_id", ids).order("id").range(from, to));
        for (const e of esc) escalated.add(e.item_id);
      }
      const { data: todayRows, error: todayErr } = await supabase
        .from("deal_admin_nudges").select("manager_user_id").eq("company_id", companyId).eq("nudge_date", today).limit(1000);
      if (todayErr) throw new Error(todayErr.message);
      const managersNudgedToday = new Set((todayRows ?? []).map((r: any) => r.manager_user_id as string));

      // 1) One digest per Deal Manager per business day.
      for (const [managerId, list] of groupByManager(items)) {
        const digest = managerDigest(list);
        const already = managersNudgedToday.has(managerId);
        const entry: any = {
          manager_user_id: managerId,
          manager: nameById.get(managerId) ?? managerId,
          title: digest.title,
          body: digest.body,
          overdue_tasks: list.filter((i) => i.item_type === "task").length,
          approvals_waiting: list.filter((i) => i.item_type === "approval").length,
          already_nudged_today: already,
          items: list.map((i) => ({
            type: i.item_type, id: i.item_id, deal: i.deal_name, title: i.title,
            prior_nudges: priorInState.get(i.item_id) ?? 0, urgent: i.urgent, high_risk: i.high_risk,
          })),
        };
        report.managers.push(entry);
        if (!live || already) continue;

        const { data: notif, error: nErr } = await supabase.from("notification_instances").insert({
          trigger_key: NUDGE_TRIGGER_KEY,
          recipient_user_id: managerId,
          channel_type: "in_app",
          status: "sent",
          title: digest.title,
          body: digest.body,
          rendered_data: {
            overdue_tasks: entry.overdue_tasks,
            approvals_waiting: entry.approvals_waiting,
            items: entry.items.slice(0, 25),
          },
          context: { source: "deal_admin_nudge", company_id: companyId, nudge_date: today },
          sent_at: now.toISOString(),
        }).select("id").single();
        if (nErr) { report.errors.push(`nudge notice ${managerId}: ${nErr.message}`); continue; }
        report.notices_sent++;
        const rows = list.filter((i) => !nudgedToday.has(i.item_id)).map((i) => ({
          company_id: companyId, item_type: i.item_type, item_id: i.item_id, deal_id: i.deal_id,
          manager_user_id: managerId, nudge_date: today, notification_id: (notif as any).id, item_state: i.state,
        }));
        const { error: insErr, data: ins } = await supabase.from("deal_admin_nudges")
          .upsert(rows, { onConflict: "item_type,item_id,nudge_date", ignoreDuplicates: true }).select("id");
        if (insErr) report.errors.push(`nudge log ${managerId}: ${insErr.message}`);
        else report.nudges_recorded += ins?.length ?? 0;
      }

      // 2) Admin visibility for items that qualify and were not escalated before.
      const toEscalate: Array<NudgeItem & { reason: EscalationReason; admins: string[] }> = [];
      for (const it of items) {
        if (escalated.has(it.item_id)) continue;
        const reason = escalationReason(it, priorInState.get(it.item_id) ?? 0);
        if (!reason) continue;
        toEscalate.push({ ...it, reason, admins: adminsToNotify(adminIds, it.manager_user_id) });
      }
      report.escalations = toEscalate.map((e) => ({
        type: e.item_type, id: e.item_id, deal: e.deal_name, title: e.title, reason: e.reason,
        manager: nameById.get(e.manager_user_id) ?? e.manager_user_id,
        admins: e.admins.map((a) => nameById.get(a) ?? a),
      }));
      if (live && toEscalate.length > 0) {
        const { data: escIns, error: escErr } = await supabase.from("deal_admin_escalations").upsert(
          toEscalate.map((e) => ({
            company_id: companyId, item_type: e.item_type, item_id: e.item_id, deal_id: e.deal_id,
            manager_user_id: e.manager_user_id, reason: e.reason, admin_user_ids: e.admins,
          })),
          { onConflict: "item_type,item_id", ignoreDuplicates: true },
        ).select("item_id");
        if (escErr) {
          report.errors.push(`escalation log: ${escErr.message}`);
        } else {
          const fresh = new Set((escIns ?? []).map((r: any) => r.item_id as string));
          const perAdmin = new Map<string, typeof toEscalate>();
          for (const e of toEscalate) {
            if (!fresh.has(e.item_id)) continue;
            for (const a of e.admins) perAdmin.set(a, [...(perAdmin.get(a) ?? []), e]);
          }
          for (const [adminId, list] of perAdmin) {
            const digest = adminDigest(list);
            const { error: aErr } = await supabase.from("notification_instances").insert({
              trigger_key: ESCALATION_TRIGGER_KEY,
              recipient_user_id: adminId,
              channel_type: "in_app",
              status: "sent",
              title: digest.title,
              body: digest.body,
              rendered_data: {
                items: list.slice(0, 25).map((i) => ({
                  type: i.item_type, id: i.item_id, deal: i.deal_name, title: i.title, reason: i.reason,
                  manager: nameById.get(i.manager_user_id) ?? null,
                })),
              },
              context: { source: "deal_admin_escalation", company_id: companyId },
              sent_at: now.toISOString(),
            });
            if (aErr) report.errors.push(`admin notice ${adminId}: ${aErr.message}`);
            else report.notices_sent++;
          }
        }
      }
    } catch (e) {
      report.errors.push((e as Error)?.message ?? String(e));
    }
  }

  return json({ ok: true, ran_at: now.toISOString(), date: today, companies });
});
