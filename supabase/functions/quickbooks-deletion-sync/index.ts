// Finds expenses and bills deleted in QuickBooks, for every connected realm.
// `recent` asks change data capture; `full` compares every Id. It only reads
// from QuickBooks and never adds or edits rows (quickbooks-sync does that).
// Removal is archive-then-delete and stays off until
// quickbooks_deletion_settings.removal_enabled is turned on.
// Callers: the managed cron secret or a platform admin.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { requireInternal } from "../_shared/requestAuth.ts";
import { getAccessToken, qbGet, queryRunner, QB_API_BASE } from "../_shared/quickbooksApi.ts";
import { CDC_LOOKBACK_DAYS, checkDeletions, type Entity, type LiveRow, type Method } from "./logic.ts";

const BodySchema = z.object({
  mode: z.enum(["recent", "full"]),
  dry_run: z.boolean().optional(),
}).strict();

const TARGETS: Array<{ entity: Entity; name: "expense" | "bill"; table: string }> = [
  { entity: "Purchase", name: "expense", table: "quickbooks_expenses" },
  { entity: "Bill", name: "bill", table: "quickbooks_bills" },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (authenticateCronRequest(req) !== null) {
    const auth = await requireInternal(req, corsHeaders, { allowAdmin: true });
    if (!auth.ok) return auth.response;
  }

  const parsed = BodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return json({ error: parsed.error.flatten() }, 400);
  const dryRun = parsed.data.dry_run === true;
  const method: Method = parsed.data.mode === "recent" ? "change_data_capture" : "full_comparison";

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data: tokens, error: tokenError } = await supabase.from("quickbooks_tokens").select("*");
    if (tokenError) throw tokenError;
    const settings = await supabase.from("quickbooks_deletion_settings").select("removal_enabled").maybeSingle();
    if (settings.error) throw settings.error;
    const removalEnabled = settings.data?.removal_enabled === true;

    const liveRows = async (table: string, realmId: string): Promise<LiveRow[]> => {
      const rows: LiveRow[] = [];
      for (let from = 0; ; ) {
        const { data, error } = await supabase
          .from(table)
          .select("qb_id, txn_date, total_amt, synced_at")
          .eq("realm_id", realmId)
          .order("qb_id")
          .range(from, from + 999);
        if (error) throw error;
        if (!data?.length) return rows;
        rows.push(...(data as LiveRow[]));
        from += data.length;
      }
    };

    const seen = new Set<string>();
    const connected = (tokens ?? []).filter((t) => {
      if (!t.realm_id || !t.user_id || seen.has(t.realm_id)) return false;
      seen.add(t.realm_id);
      return true;
    });

    const realms = await Promise.all(connected.map(async (token) => {
      const realmId: string = token.realm_id;
      try {
        const accessToken = await getAccessToken(supabase, token);
        const query = queryRunner(realmId, accessToken);
        const since = new Date(Date.now() - CDC_LOOKBACK_DAYS * 86_400_000).toISOString();
        let changed: Promise<any> | null = null;
        const changes = () =>
          (changed ??= qbGet(
            `${QB_API_BASE}/${realmId}/cdc?entities=Purchase,Bill&changedSince=${encodeURIComponent(since)}`,
            accessToken,
          ));

        const checks = [];
        for (const target of TARGETS) {
          const result = await checkDeletions({
            entity: target.entity,
            method,
            query,
            changes,
            liveRows: () => liveRows(target.table, realmId),
            remove: async (ids, reason) => {
              const { data, error } = await supabase.rpc("archive_deleted_quickbooks_rows", {
                p_entity: target.name, p_realm_id: realmId, p_qb_ids: ids, p_reason: reason,
              });
              if (error) throw new Error(error.message);
              return data as number;
            },
            removalEnabled,
            dryRun,
          });
          const candidates = result.candidates.map(({ qb_id, txn_date, total_amt }) => ({ qb_id, txn_date, total_amt }));
          const log = await supabase.from("quickbooks_deletion_runs").insert({
            user_id: token.user_id, realm_id: realmId, entity: target.name, method, status: result.status,
            dry_run: dryRun, live_count: result.liveCount, candidate_count: candidates.length,
            removed_count: result.removed, candidates, message: result.message ?? null,
          });
          if (log.error) console.error("[quickbooks-deletion-sync] log not saved", log.error.message);
          checks.push({
            entity: target.name, status: result.status, live_count: result.liveCount,
            removed: result.removed, candidates, ...(result.message ? { message: result.message } : {}),
          });
        }
        return { realm_id: realmId, checks };
      } catch (e) {
        return { realm_id: realmId, error: e instanceof Error ? e.message : String(e) };
      }
    }));

    const failures = realms.filter((r) => r.error || r.checks?.some((c) => c.status === "failed")).length;
    const summary = { ok: failures === 0, mode: parsed.data.mode, dry_run: dryRun, removal_enabled: removalEnabled, realms };
    console.log("[quickbooks-deletion-sync]", JSON.stringify(summary));
    return json(summary, failures === 0 ? 200 : 207);
  } catch (err) {
    console.error("[quickbooks-deletion-sync] error", err);
    return json({ error: err instanceof Error ? err.message : "Unknown error" }, 500);
  }
});
