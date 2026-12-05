import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";

export default defineTool({
  name: "recalculate_deal_hours",
  title: "Recalculate a deal's hour totals",
  description:
    "A deal's pre-signing and post-signing hours cannot be typed in directly: the app calculates them as the sum of the deal's weekly entries. This tool brings the stored totals back in line with the logged entries when they have drifted. It refuses (and changes nothing) when the deal has no logged weekly entries, so older totals entered before weekly logging are never wiped. Defaults to dry_run=true (preview only); pass dry_run=false to save. The old and new totals are recorded in the deal's activity and audit history. To change the totals themselves, add or edit weekly entries with write_deal_hours.",
  inputSchema: {
    deal_id: z.string().uuid(),
    dry_run: z.boolean().default(true),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ deal_id, dry_run }, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const sb = supabaseForUser(ctx);
    const { data, error } = await sb.rpc("mcp_recalculate_deal_hours", { p_deal_id: deal_id, p_dry_run: dry_run });
    if (error) return errorResult(error.message);
    return textResult(data ?? {}, { dry_run });
  },
});
