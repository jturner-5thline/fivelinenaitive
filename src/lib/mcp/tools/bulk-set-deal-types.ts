import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { loadWorkspaceDealTypes, parseStoredDealTypes } from "../dealTypeFilter";
import { applyDealTypeChanges, coerceUpdatesInput, dealTypeListSchema, planDealTypeChange, resolveDealTypeList, type DealTypeWriteItem } from "../dealTypeWrites";

const updateSchema = z.object({
  deal_id: z.string().uuid(),
  deal_type: dealTypeListSchema.describe('Deal Type ids or labels, e.g. ["abl","Growth Capital"]. [] with mode "replace" clears the field.'),
  mode: z.enum(["replace", "add"]).default("replace").describe('"replace" sets exactly this list; "add" merges it into the deal\'s current types without duplicates.'),
}).strict();

type DealRow = { id: string; company: string | null; pipeline_id: string | null; deal_type: string | null };

export default defineTool({
  name: "bulk_set_deal_types",
  title: "Bulk set deal types",
  description:
    'Set the Deal Type (deals.deal_type) on up to 200 existing deals in one call. Each update is { deal_id, deal_type (ids or labels from list_field_options deals.deal_type, case-insensitive), mode ("replace" default | "add") }. dry_run defaults to TRUE and changes nothing: each item returns deal_id, company, pipeline, old_deal_type (the value before this call, shown as stored, including legacy free text; current_deal_type is the same value under its earlier name), new_deal_type and status would_change | no_change | error (deal not found or not accessible, invalid deal type). With dry_run:false every valid item is applied and invalid ones are skipped (status changed | no_change | error); one bad item never blocks the rest. Same validation, storage format, permissions and deal activity / audit logging as update_deal deal_type. Only the Deal Type changes: stage, pipeline, value, dates, owner and history are untouched and no new deal types are created. Requires user approval.',
  inputSchema: {
    updates: z.preprocess(coerceUpdatesInput, z.array(updateSchema).min(1).max(200)).describe("1 to 200 items, each { deal_id, deal_type, mode }."),
    dry_run: z.boolean().default(true).describe("true (default) previews only; false saves."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ updates, dry_run }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const sb = supabaseForUser(ctx);
    try {
      const types = await loadWorkspaceDealTypes(sb, ctx.getUserId());
      const ids = Array.from(new Set(updates.map((u) => u.deal_id)));
      const deals = new Map<string, DealRow>();
      for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await sb.from("deals").select("id, company, pipeline_id, deal_type").in("id", ids.slice(i, i + 100));
        if (error) return errorResult(error.message);
        for (const d of (data ?? []) as DealRow[]) deals.set(String(d.id), d);
      }
      const { data: pipelines, error: pipelineErr } = await sb.from("deal_pipelines").select("id, name, is_default");
      if (pipelineErr) return errorResult(pipelineErr.message);
      const pipelineRows = (pipelines ?? []) as Array<{ id: string; name: string; is_default: boolean | null }>;
      const pipelineName = (id: string | null) => (id ? pipelineRows.find((p) => p.id === id) : pipelineRows.find((p) => p.is_default))?.name ?? null;

      const seen = new Set<string>();
      const writes: DealTypeWriteItem[] = [];
      const results = updates.map((u, index) => {
        const deal = deals.get(u.deal_id);
        const base = { index, deal_id: u.deal_id, mode: u.mode };
        if (!deal) return { ...base, status: "error", error: "Deal not found or not accessible." };
        const info = { ...base, company: deal.company, pipeline: pipelineName(deal.pipeline_id), old_deal_type: deal.deal_type, current_deal_type: deal.deal_type };
        if (seen.has(u.deal_id)) return { ...info, status: "error", error: "This deal appears more than once in the call; only the first entry is used." };
        seen.add(u.deal_id);
        const resolved = resolveDealTypeList(u.deal_type, types);
        if ("error" in resolved) return { ...info, status: "error", error: resolved.error };
        const plan = planDealTypeChange(deal.deal_type, resolved.ids, u.mode, types);
        const item = { ...info, new_deal_type: plan.next, ...(plan.note ? { note: plan.note } : {}) };
        if (!plan.changed) return { ...item, status: "no_change" };
        writes.push({ deal_id: u.deal_id, expected: deal.deal_type, deal_type: plan.stored });
        return { ...item, status: dry_run ? "would_change" : "pending" };
      });

      if (!dry_run && writes.length) {
        const saved = await applyDealTypeChanges(sb, writes, "mcp bulk_set_deal_types");
        for (const r of results as Array<Record<string, unknown>>) {
          if (r.status !== "pending") continue;
          const res = saved.get(String(r.deal_id));
          if (!res) { r.status = "error"; r.error = "No result returned for this deal; nothing was confirmed as saved."; continue; }
          r.status = res.status;
          if (res.status === "error") { r.error = res.error ?? "Save failed."; delete r.new_deal_type; }
          else r.new_deal_type = parseStoredDealTypes(res.deal_type, types);
        }
      }
      const count = (s: string) => results.filter((r) => r.status === s).length;
      const summary = {
        dry_run, total: results.length,
        ...(dry_run ? { would_change: count("would_change") } : { changed: count("changed") }),
        no_change: count("no_change"), errors: count("error"),
      };
      return textResult({ summary, results }, { summary, results });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
