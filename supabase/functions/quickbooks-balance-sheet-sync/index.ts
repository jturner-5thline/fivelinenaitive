// Stores QuickBooks reports for every connected realm: a balance sheet for
// today and for the previous month-end once that month has closed, AR and AP
// aging as of now, and year-to-date cash flow for the same two dates. Runs on the managed
// `quickbooks-balance-sheet-daily` schedule; platform admins may run it by hand.
// It only asks quickbooks-sync to add new report rows and never edits stored ones.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireInternal } from "../_shared/requestAuth.ts";
import {
  CATCH_UP_PER_RUN,
  MONTH_END_HISTORY_START,
  localDate,
  monthEndsBetween,
  planMonthEndBackfill,
  needsAgingReport,
  planBalanceSheetDates,
  planCashFlowPeriods,
  previousMonthEnd,
} from "./logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// `backfill` runs only the month-end balance sheets missing since `from`, at
// most `max_per_realm` per realm per call; call again while `remaining` > 0.
const BodySchema = z.object({
  dry_run: z.boolean().optional(),
  backfill: z.object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    max_per_realm: z.number().int().min(1).max(12).optional(),
  }).strict().optional(),
}).strict();

const BACKFILL_DEFAULT_PER_REALM = 6;
const BACKFILL_PAUSE_MS = 400;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (authenticateCronRequest(req) !== null) {
    const auth = await requireInternal(req, corsHeaders, { allowAdmin: true });
    if (!auth.ok) return auth.response;
  }

  const rawBody = await req.json().catch(() => ({}));
  const parsed = BodySchema.safeParse(rawBody ?? {});
  if (!parsed.success) return json({ error: parsed.error.flatten() }, 400);
  const dryRun = parsed.data.dry_run === true;
  const backfill = parsed.data.backfill;

  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
    const now = new Date();
    const today = localDate(now);
    const monthEnd = previousMonthEnd(today);

    const { data: tokens, error: tokenError } = await supabase
      .from("quickbooks_tokens")
      .select("user_id, realm_id, company_id");
    if (tokenError) throw tokenError;

    type Task = {
      report: "balance_sheet" | "ar_aging" | "ap_aging" | "cash_flow";
      start_date?: string;
      end_date?: string;
    };

    const reportRows = (realmId: string, reportType: Task["report"]) =>
      supabase
        .from("quickbooks_reports")
        .select("period_start, period_end, synced_at")
        .eq("realm_id", realmId)
        .eq("report_type", reportType);

    const historyStart = backfill?.from ?? MONTH_END_HISTORY_START;
    const remaining = new Map<string, number>();

    const planFor = async (realmId: string): Promise<Task[]> => {
      const tasks: Task[] = [];

      const bs = await reportRows(realmId, "balance_sheet")
        .in("period_end", [...new Set([today, ...monthEndsBetween(historyStart, monthEnd)])]);
      if (bs.error) throw bs.error;

      if (backfill) {
        const plan = planMonthEndBackfill(now, bs.data ?? [], historyStart, backfill.max_per_realm ?? BACKFILL_DEFAULT_PER_REALM);
        remaining.set(realmId, plan.remaining);
        return plan.dates.map((date) => ({ report: "balance_sheet" as const, start_date: date, end_date: date }));
      }

      const planned = planBalanceSheetDates(now, bs.data ?? []);
      // Older month-ends that were missed (a failed run, a new realm) are
      // picked up a few at a time so the cash history fills itself.
      const missed = planMonthEndBackfill(now, bs.data ?? [], historyStart).dates
        .filter((date) => !planned.includes(date))
        .slice(0, CATCH_UP_PER_RUN);
      for (const date of [...missed, ...planned]) {
        tasks.push({ report: "balance_sheet", start_date: date, end_date: date });
      }

      for (const report of ["ar_aging", "ap_aging"] as const) {
        const latest = await reportRows(realmId, report).order("synced_at", { ascending: false }).limit(1);
        if (latest.error) throw latest.error;
        if (needsAgingReport(now, latest.data ?? [])) tasks.push({ report });
      }

      // A cash-flow period counts as stored when either table holds it.
      const candidates = planCashFlowPeriods(now, []);
      const ends = candidates.map((p) => p.end_date);
      if (ends.length) {
        const [reports, buckets] = await Promise.all([
          reportRows(realmId, "cash_flow").in("period_end", ends),
          supabase
            .from("qbo_cashflow_snapshots")
            .select("period_start, period_end")
            .eq("realm_id", realmId)
            .in("period_end", ends),
        ]);
        if (reports.error) throw reports.error;
        if (buckets.error) throw buckets.error;
        for (const period of planCashFlowPeriods(now, [...(reports.data ?? []), ...(buckets.data ?? [])])) {
          tasks.push({ report: "cash_flow", ...period });
        }
      }
      return tasks;
    };

    const label = (task: Task) =>
      task.report === "cash_flow"
        ? `cash_flow ${task.start_date}..${task.end_date}`
        : task.end_date
          ? `${task.report} ${task.end_date}`
          : task.report;

    // quickbooks-sync reports success even when a row was not saved, so
    // confirm rows newer than this run exist.
    const confirmStored = async (realmId: string, task: Task): Promise<string | null> => {
      let query = supabase
        .from("quickbooks_reports")
        .select("id", { count: "exact", head: true })
        .eq("realm_id", realmId)
        .eq("report_type", task.report)
        .gte("synced_at", now.toISOString());
      if (task.report === "balance_sheet") query = query.eq("period_end", task.end_date!);
      if (task.report === "cash_flow") {
        query = query.eq("period_start", task.start_date!).eq("period_end", task.end_date!);
      }
      const { count, error } = await query;
      if (error || !count) return error?.message ?? "no row stored";
      if (task.report !== "cash_flow") return null;

      const buckets = await supabase
        .from("qbo_cashflow_snapshots")
        .select("id", { count: "exact", head: true })
        .eq("realm_id", realmId)
        .eq("period_start", task.start_date!)
        .eq("period_end", task.end_date!);
      if (buckets.error || !buckets.count) return buckets.error?.message ?? "no monthly cash-flow rows stored";
      return null;
    };

    const seen = new Set<string>();
    const connected = (tokens ?? []).filter((token) => {
      if (!token.realm_id || !token.user_id || seen.has(token.realm_id)) return false;
      seen.add(token.realm_id);
      return true;
    });

    // Realms run side by side (QuickBooks limits are per realm); reports for
    // one realm run one after another.
    const realms = await Promise.all(connected.map(async (token) => {
      const entry: Record<string, unknown> = { realm_id: token.realm_id };
      try {
        const tasks = await planFor(token.realm_id);
        entry.planned = tasks.map(label);
        if (backfill) entry.remaining = remaining.get(token.realm_id) ?? 0;
        if (dryRun) return entry;

        const stored: string[] = [];
        const failed: Array<{ report: string; error: string }> = [];
        for (const task of tasks) {
          const res = await fetch(`${SUPABASE_URL}/functions/v1/quickbooks-sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-internal-secret": SUPABASE_SERVICE_ROLE_KEY,
              "x-sync-user-id": token.user_id,
            },
            body: JSON.stringify({
              syncType: task.report,
              realmId: token.realm_id,
              ...(token.company_id ? { company_id: token.company_id } : {}),
              ...(task.start_date ? { start_date: task.start_date, end_date: task.end_date } : {}),
              ...(task.report === "cash_flow" ? { accounting_method: "Accrual" } : {}),
            }),
          });
          const text = await res.text();
          if (!res.ok) {
            failed.push({ report: label(task), error: `HTTP ${res.status}: ${text.slice(0, 200)}` });
            continue;
          }
          const problem = await confirmStored(token.realm_id, task);
          if (problem) failed.push({ report: label(task), error: problem });
          else stored.push(label(task));
          if (backfill) await pause(BACKFILL_PAUSE_MS);
        }
        entry.stored = stored;
        if (failed.length) entry.failed = failed;
      } catch (e) {
        entry.error = e instanceof Error ? e.message : String(e);
      }
      return entry;
    }));

    const failures = realms.filter((r) => r.error || r.failed).length;
    const summary = { ok: failures === 0, dry_run: dryRun, ...(backfill ? { backfill: { from: historyStart } } : {}), today, month_end: monthEnd, realms };
    console.log("[quickbooks-balance-sheet-sync]", JSON.stringify(summary));
    return json(summary, failures === 0 ? 200 : 207);
  } catch (err) {
    console.error("[quickbooks-balance-sheet-sync] error", err);
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
