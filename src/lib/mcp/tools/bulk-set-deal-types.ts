import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { dealTypeUpdatesSchema, runBulkDealTypeUpdate } from "../dealTypeWrites";

export default defineTool({
  name: "bulk_set_deal_types",
  title: "Bulk set deal types",
  description:
    'Set the Deal Type (deals.deal_type) on up to 200 existing deals in one call. Each update is { deal_id, deal_type (ids or labels from list_field_options deals.deal_type, case-insensitive), mode ("replace" default | "add") }. dry_run defaults to TRUE and changes nothing. Returns summary counts (would_change on a dry run or changed on a save, no_change, errors) and, with response_mode "compact" (default), one short row per item: deal_id, company, old_deal_type (the value before this call, as stored, including legacy free text), new_deal_type, status (would_change | changed | no_change | error) and error when it failed (deal not found or not accessible, invalid deal type); "summary" returns the counts plus only the failed rows. Full deal records are never returned. With dry_run:false every valid item is applied and invalid ones are skipped; one bad item never blocks the rest. Same validation, storage format, permissions and deal activity / audit logging as update_deal deal_type (update_deal deal_type_updates runs this same operation). Only the Deal Type changes: stage, pipeline, value, dates, owner and history are untouched and no new deal types are created. Requires user approval.',
  inputSchema: {
    updates: dealTypeUpdatesSchema.describe("1 to 200 items, each { deal_id, deal_type, mode }."),
    dry_run: z.boolean().default(true).describe("true (default) previews only; false saves."),
    response_mode: z.enum(["summary", "compact"]).default("compact").describe('"compact" (default) = counts plus one short row per item; "summary" = counts plus failed rows only.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ updates, dry_run, response_mode }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    try {
      const out = await runBulkDealTypeUpdate(supabaseForUser(ctx), ctx.getUserId(), updates, { dry_run, response_mode, source: "mcp bulk_set_deal_types" });
      return textResult(out, { summary: out.summary });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
