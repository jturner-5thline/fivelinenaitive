import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { pageInfo, pagination } from "../lenderRelationshipData";

export default defineTool({
  name: "list_lender_performance",
  title: "List funding-source performance scores",
  description: "Read-only: lender_performance_scores rows with lender name, filtered by lender_ids and overall_label; most recently computed first; paginated. Each row also has structured responsiveness fields read from the scorecard: reply_rate_pct, median_reply_hours, unresponsive_deals, emails_measured, window_used (\"last 12 months\" or \"all time\"); null when there is no email history. Optional as_of (YYYY-MM-DD) returns each lender's dated copy on or before that date (today or later = current scorecards).",
  inputSchema: {
    lender_ids: z.array(z.string().uuid()).max(200).optional(),
    overall_label: z.enum(["strong", "mixed", "weak"]).optional(),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "as_of must be YYYY-MM-DD").optional()
      .describe("Scorecards as they stood on this date."),
    ...pagination,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (i, ctx) => {
    const authErr = requireAuth(ctx); if (authErr) return authErr;
    let q = supabaseForUser(ctx).rpc("lender_scorecards", i.as_of ? { p_as_of: i.as_of } : {}, { count: "exact" });
    if (i.lender_ids?.length) q = q.in("lender_id", i.lender_ids);
    if (i.overall_label) q = q.eq("overall_label", i.overall_label);
    const { data, error, count } = await q.order("computed_at", { ascending: false }).order("lender_id").range(i.offset, i.offset + i.limit - 1);
    if (error) return errorResult(error.message);
    const scores = ((data ?? []) as Array<Record<string, unknown>>).map(({ lender_name, ...row }) => ({ ...row, master_lenders: { name: lender_name ?? null } }));
    return textResult({ scores, ...(i.as_of ? { as_of: i.as_of } : {}), ...pageInfo(i.offset, i.limit, scores.length, count) }, { count: scores.length, total_count: count ?? null });
  },
});
