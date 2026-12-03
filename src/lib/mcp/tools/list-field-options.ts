import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult } from "../supabase";
import { FIELD_OPTION_KEYS, WORKSPACE_OPTION_KEYS, loadFieldOptions, type FieldOptionKey } from "../fieldOptions";
import { callerCompanyId } from "../channelPartners";

export default defineTool({
  name: "list_field_options",
  title: "List allowed field values",
  description: `Read-only. Return the option list the app's dropdowns and filters use for a field, so writes use valid values. Supported table.column keys: ${FIELD_OPTION_KEYS.join(", ")}. Pass one or more as fields, or table + column. create_lender/update_lender and create_deal reject values outside these lists unless allow_new_options: true. deals.* keys (deal_type, engagement_type, sourced_via, business_model, exclusivity, status, deal_class and pipeline-specific fields) are the lists create_deal validates against; coded lists return ids with labels. deal_lenders.pass_reason returns the funding-source Pass Reason pick list (value/label pairs in dropdown order, multi-select stored comma-separated) that update_deal_lender validates against.`,
  inputSchema: {
    fields: z.array(z.enum(FIELD_OPTION_KEYS)).min(1).max(FIELD_OPTION_KEYS.length).optional(),
    table: z.string().trim().max(80).optional(),
    column: z.string().trim().max(80).optional(),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ fields, table, column }, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const keys: string[] = fields ?? (table && column ? [`${table}.${column}`] : [...FIELD_OPTION_KEYS]);
    const bad = keys.filter((k) => !(FIELD_OPTION_KEYS as readonly string[]).includes(k));
    if (bad.length) return errorResult(`Unsupported field(s): ${bad.join(", ")}. Supported: ${FIELD_OPTION_KEYS.join(", ")}.`);
    const sb = supabaseForUser(ctx);
    try {
      const companyId = keys.some((k) => WORKSPACE_OPTION_KEYS.includes(k)) ? await callerCompanyId(sb, ctx.getUserId()) : null;
      const options = await Promise.all(keys.map((k) => loadFieldOptions(sb, k as FieldOptionKey, companyId, ctx.getUserId())));
      return textResult({ options }, { count: options.length });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
