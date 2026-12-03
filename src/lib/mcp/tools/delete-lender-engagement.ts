import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { writeProvenance } from "../lenderRelatedWrites";

const TOOL = "delete_lender_engagement";
export default defineTool({
  name: TOOL,
  title: "Delete a funding source engagement",
  description: "Permanently delete one lender_engagements row by engagement_id, or up to 50 by engagement_ids (all-or-nothing: if any id is missing or not deletable, nothing is deleted). Acts as the caller under existing RLS: only the person who logged an engagement, or an admin, can delete it. An id that is not visible returns \"Record not found or access denied\" and changes nothing. Each deleted row is written in full to lender_audit_logs on its funding source (old_value) with source and change_reason. Requires confirm:true. Returns { deleted: true, engagement } or, for engagement_ids, { deleted: true, count, engagements }.",
  inputSchema: {
    engagement_id: z.string().uuid().optional().describe("lender_engagements.id (from list_lender_engagements or log_lender_engagement). Use this or engagement_ids, not both."),
    engagement_ids: z.array(z.string().uuid()).min(1).max(50).optional().describe("Several lender_engagements ids to delete together (max 50), all-or-nothing."),
    confirm: z.literal(true).describe("Must be true; the delete cannot be undone."),
    ...writeProvenance,
  },
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const authErr = requireAuth(ctx); if (authErr) return authErr;
    if (Boolean(input.engagement_id) === Boolean(input.engagement_ids)) return errorResult("Provide exactly one of engagement_id or engagement_ids.");
    const ids = input.engagement_id ? [input.engagement_id] : input.engagement_ids!;
    const { data, error } = await supabaseForUser(ctx).rpc("mcp_delete_lender_engagements", {
      p_engagement_ids: ids, p_confirm: input.confirm, p_source: input.source ?? null, p_change_reason: input.change_reason ?? null,
    });
    if (error) return errorResult(error.message);
    const rows = ((data as { engagements?: unknown[] } | null)?.engagements ?? []) as unknown[];
    return textResult(input.engagement_id ? { deleted: true, engagement: rows[0] ?? null } : { deleted: true, count: rows.length, engagements: rows });
  },
});
