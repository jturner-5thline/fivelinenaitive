import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { writeProvenance } from "../lenderRelatedWrites";

export default defineTool({
  name: "merge_companies", title: "Merge CRM companies",
  description: "Merge duplicate CRM companies INTO one kept company, in a single transaction that rolls back on any failure. Moves contacts, deals (company and referred-by), funding-source links and engagements, company owners (crm_company_team), activities, attachments, tasks, recorded meetings, channel partner cards (status notes and history kept), related-party links, child companies and contact-match history to the kept company; fills only EMPTY fields on the kept company; adds the merged companies' domains to additional_domains; appends their notes prefixed 'From merged record: <name>'; writes field-level audit rows plus one audit entry holding each merged company's full last state; then deletes the merged companies. Same-workspace only, caller must be a workspace member. dry_run defaults to true and returns counts of what would move, fields that would fill, duplicates that would be dropped and field conflicts (the kept value wins) without changing anything. The real merge needs dry_run:false AND confirm:true. Funding sources themselves are not merged (use merge_lenders). Sends no emails or webhooks.",
  inputSchema: {
    keep_company_id: z.string().uuid().describe("The company that is kept."),
    merge_company_ids: z.array(z.string().uuid()).min(1).max(50).describe("Duplicate companies to merge into the kept company; they are deleted after their records move."),
    dry_run: z.boolean().default(true).describe("Preview only (default). Nothing is changed."),
    confirm: z.literal(true).optional().describe("Required, together with dry_run:false, for the real merge."),
    ...writeProvenance,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  handler: async ({ keep_company_id, merge_company_ids, dry_run, confirm, source, change_reason }, ctx) => {
    const err = requireAuth(ctx); if (err) return err;
    const ids = Array.from(new Set(merge_company_ids)).filter((id) => id !== keep_company_id);
    if (!ids.length) return errorResult("merge_company_ids must name at least one company other than keep_company_id.");
    const preview = dry_run !== false;
    if (!preview && confirm !== true) return errorResult("confirm: true is required to merge (or keep dry_run: true to preview).");
    const { data, error } = await supabaseForUser(ctx).rpc("merge_companies", {
      p_keep_company_id: keep_company_id, p_merge_company_ids: ids, p_dry_run: preview, p_confirm: !preview,
      p_source: source ?? "mcp:merge_companies", p_change_reason: change_reason ?? null,
    });
    return error ? errorResult(error.message) : textResult(data);
  },
});
