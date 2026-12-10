// Stores a QuickBooks balance sheet for every connected realm: today's, and
// the previous month-end once that month has closed. Runs on the managed
// `quickbooks-balance-sheet-daily` schedule; platform admins may run it by hand.
// It only asks quickbooks-sync to add new report rows and never edits stored ones.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireInternal } from "../_shared/requestAuth.ts";
import { localDate, planBalanceSheetDates, previousMonthEnd } from "./logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const BodySchema = z.object({ dry_run: z.boolean().optional() }).strict();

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

    const storedFor = async (realmId: string) => {
      const { data, error } = await supabase
        .from("quickbooks_reports")
        .select("period_end, synced_at")
        .eq("realm_id", realmId)
        .eq("report_type", "balance_sheet")
        .in("period_end", [today, monthEnd]);
      if (error) throw error;
      return data ?? [];
    };

    const realms: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();

    for (const token of tokens ?? []) {
      if (!token.realm_id || !token.user_id || seen.has(token.realm_id)) continue;
      seen.add(token.realm_id);
      const entry: Record<string, unknown> = { realm_id: token.realm_id };
      realms.push(entry);

      try {
        const planned = planBalanceSheetDates(now, await storedFor(token.realm_id));
        entry.planned = planned;
        if (dryRun) continue;

        const stored: string[] = [];
        const failed: Array<{ period_end: string; error: string }> = [];
        for (const periodEnd of planned) {
          const res = await fetch(`${SUPABASE_URL}/functions/v1/quickbooks-sync`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-internal-secret": SUPABASE_SERVICE_ROLE_KEY,
              "x-sync-user-id": token.user_id,
            },
            body: JSON.stringify({
              syncType: "balance_sheet",
              realmId: token.realm_id,
              ...(token.company_id ? { company_id: token.company_id } : {}),
              start_date: periodEnd,
              end_date: periodEnd,
            }),
          });
          const text = await res.text();
          if (!res.ok) {
            failed.push({ period_end: periodEnd, error: `HTTP ${res.status}: ${text.slice(0, 200)}` });
            continue;
          }
          // quickbooks-sync reports success even when the row was not saved,
          // so confirm a row newer than this run exists.
          const { count, error } = await supabase
            .from("quickbooks_reports")
            .select("id", { count: "exact", head: true })
            .eq("realm_id", token.realm_id)
            .eq("report_type", "balance_sheet")
            .eq("period_end", periodEnd)
            .gte("synced_at", now.toISOString());
          if (error || !count) {
            failed.push({ period_end: periodEnd, error: error?.message ?? "no row stored" });
          } else {
            stored.push(periodEnd);
          }
        }
        entry.stored = stored;
        if (failed.length) entry.failed = failed;
      } catch (e) {
        entry.error = e instanceof Error ? e.message : String(e);
      }
    }

    const failures = realms.filter((r) => r.error || r.failed).length;
    const summary = { ok: failures === 0, dry_run: dryRun, today, month_end: monthEnd, realms };
    console.log("[quickbooks-balance-sheet-sync]", JSON.stringify(summary));
    return json(summary, failures === 0 ? 200 : 207);
  } catch (err) {
    console.error("[quickbooks-balance-sheet-sync] error", err);
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
