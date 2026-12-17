import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { isChannelPartnerMissing } from "../../crm/companyReuse";
import { presentDealRow } from "../dealFieldOptions";
import { supabaseForUser, requireAuth, textResult, errorResult, withStageLabels, resolveStageInput } from "../supabase";
import { COUNTED_AS_REFERRAL_FILTER, loadReferralCredit } from "../referralCredit";
import { describeSourcedVia, parseSourcedVia, sourcedViaInput, sourcedViaMatchInput, sourcedViaOrExpression } from "../sourcedVia";

export default defineTool({
  name: "list_deals",
  title: "List deals",
  description:
    "List EVERY deal the signed-in user can see, across ALL pipelines. No implicit pipeline, owner, stage, or status filter is applied — results are only narrowed by the filters you pass explicitly. By default returns a summary column set: id, company, stage (raw pipeline-scoped stage id), stage_label (the human stage name from the deal's assigned pipeline — ALWAYS report this, never the raw id, because stage ids are overloaded across pipelines), pipeline_id, pipeline_name, value, closing_date, created_at, deal_owner, manager, status, sourced_via, counted_as_referral (true = Yes, false = No, null = Auto), updated_at; every row also carries referral_credit (\"referral\", \"channel_partner\" or null) from the shared rule: Counted as referral, else Sourced Via Referral / Channel Partner. Filter on the field with `counted_as_referral` (auto | yes | no). Filter by lead source with `sourced_via` (e.g. \"Inbound\"; case-insensitive; `sourced_via_match: \"starts_with\"` also matches variants like \"Referral - Service Provider\"). Pass `fields: \"*\"` to get EVERY column on each deal (all pipeline-specific fields included — this is how you extract complete deal records in bulk), or a comma-separated column list to choose your own set; use `describe_schema` with table `deals` to see the available column names. Pagination: pass `limit` and `offset`; the response includes `total_count` (matching rows regardless of limit), `returned`, `next_offset`, and `has_more` — keep calling with `next_offset` until `has_more` is false to walk the entire set across all pipelines. The response also includes `pipeline_breakdown` (distinct pipelines present in this page) so you can confirm coverage.",
  inputSchema: {
    query: z.string().trim().min(1).max(200).optional().describe("Substring search across the company / deal name."),
    stage: z.string().trim().min(1).max(100).optional().describe("Stage id (e.g. 'nda-needs-list') or the stage's display label; requires pipeline_id when passing a label."),
    pipeline_id: z.string().uuid().optional().describe("Optional. Omit to include deals from every pipeline."),
    status: z.string().trim().min(1).max(60).optional(),
    owner_email: z.string().trim().min(1).max(200).optional().describe("Optional substring match on deal_owner."),
    created_from: z.string().trim().max(40).optional().describe("ISO date/timestamp lower bound on created_at (inclusive)."),
    created_to: z.string().trim().max(40).optional().describe("ISO date/timestamp upper bound on created_at (exclusive)."),
    closing_from: z.string().trim().max(40).optional().describe("ISO date lower bound on closing_date (inclusive)."),
    closing_to: z.string().trim().max(40).optional().describe("ISO date upper bound on closing_date (exclusive)."),
    channel_partner_id: z.string().uuid().optional().describe("Only deals linked to this channel partner (deals.channel_partner_id)."),
    counted_as_referral: z.enum(["auto", "yes", "no"]).optional().describe('Only deals whose "Counted as referral" field is Auto (not set), Yes or No.'),
    sourced_via: sourcedViaInput,
    sourced_via_match: sourcedViaMatchInput,
    fields: z
      .string()
      .trim()
      .max(4000)
      .optional()
      .describe("Columns to return: '*' for every column on the deal, or a comma-separated column list. Defaults to the summary set."),
    limit: z.number().int().min(1).max(1000).default(200),
    offset: z.number().int().min(0).default(0).describe("Row offset for pagination; use `next_offset` from the previous response."),
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (
    { query, stage, pipeline_id, status, owner_email, created_from, created_to, closing_from, closing_to, sourced_via, sourced_via_match, channel_partner_id, counted_as_referral, fields, limit, offset },
    ctx,
  ) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const { filter: sourceFilter, error: sourceError } = parseSourcedVia(sourced_via, sourced_via_match);
    if (sourceError) return errorResult(sourceError);
    const sb = supabaseForUser(ctx);
    const stageFilter = stage ? await resolveStageInput(sb, pipeline_id, stage) : undefined;

    const DEFAULT_FIELDS =
      "id, company, stage, status, value, closing_date, created_at, pipeline_id, deal_owner, manager, sourced_via, channel_partner_id, counted_as_referral, updated_at";
    // `fields` is a column projection, never raw SQL: allow only identifier
    // characters, and always keep the columns the stage-label resolver needs.
    let selection = DEFAULT_FIELDS;
    if (fields) {
      const raw = fields.trim();
      if (!/^[A-Za-z0-9_,*\s]+$/.test(raw)) {
        return errorResult("`fields` may only contain column names separated by commas, or '*'.");
      }
      if (raw === "*") {
        selection = "*";
      } else {
        const cols = raw.split(",").map((c) => c.trim()).filter(Boolean);
        for (const required of ["id", "stage", "pipeline_id"]) {
          if (!cols.includes(required)) cols.push(required);
        }
        // Sale Type is stored as a list in dd_sale_types and returned as dd_sale_type.
        if (cols.includes("dd_sale_type") && !cols.includes("dd_sale_types")) cols.push("dd_sale_types");
        // The expected-fee flag needs the deal class next to the fee.
        if (cols.includes("total_fee") && !cols.includes("deal_class")) cols.push("deal_class");
        selection = cols.join(", ");
      }
    }

    // Stable ordering is required for correct cursoring across the whole set.
    let q = sb
      .from("deals")
      .select(selection, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(offset, offset + limit - 1);

    if (stageFilter) q = q.eq("stage", stageFilter);
    if (pipeline_id) q = q.eq("pipeline_id", pipeline_id);
    if (status) q = q.eq("status", status);
    if (owner_email) q = q.ilike("deal_owner", `%${owner_email}%`);
    if (query) q = q.ilike("company", `%${query}%`);
    if (created_from) q = q.gte("created_at", created_from);
    if (created_to) q = q.lt("created_at", created_to);
    if (closing_from) q = q.gte("closing_date", closing_from);
    if (closing_to) q = q.lt("closing_date", closing_to);
    if (channel_partner_id) q = q.eq("channel_partner_id", channel_partner_id);
    if (counted_as_referral) {
      const wanted = COUNTED_AS_REFERRAL_FILTER[counted_as_referral];
      q = wanted === null ? q.is("counted_as_referral", null) : q.eq("counted_as_referral", wanted);
    }
    if (sourceFilter) q = q.or(sourcedViaOrExpression(sourceFilter));

    const { data, error, count } = await q;
    if (error) return errorResult(error.message);
    const labelled = await withStageLabels(sb, (data ?? []) as unknown as { stage?: string; pipeline_id?: string }[]);
    // Flag deals marked Channel Partner that do not say which partner (only when both columns were selected).
    // Referral credit comes from the shared database definition (Counted as referral, else Sourced Via).
    let credit: Awaited<ReturnType<typeof loadReferralCredit>>;
    try { credit = await loadReferralCredit(sb, labelled.map((r) => (r as unknown as { id: string }).id)); } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
    const rows = labelled.map((r0) => {
      const r1 = presentDealRow(r0 as Record<string, unknown>) as typeof r0;
      const r = { ...r1, referral_credit: credit.get((r1 as unknown as { id: string }).id) ?? null };
      const d = r as { sourced_via?: string | null; channel_partner_id?: string | null };
      return "sourced_via" in d && "channel_partner_id" in d ? { ...r, channel_partner_missing: isChannelPartnerMissing(d) } : r;
    });

    const breakdown = new Map<string, { pipeline_id: string | null; pipeline_name: string | null; deals: number }>();
    for (const r of rows) {
      const key = r.pipeline_id ?? "none";
      const entry = breakdown.get(key) ?? { pipeline_id: r.pipeline_id ?? null, pipeline_name: r.pipeline_name ?? null, deals: 0 };
      entry.deals += 1;
      breakdown.set(key, entry);
    }

    const total_count = count ?? rows.length;
    const next = offset + rows.length;
    const has_more = next < total_count;

    const payload = {
      total_count,
      returned: rows.length,
      offset,
      next_offset: has_more ? next : null,
      has_more,
      ...(sourceFilter ? { sourced_via_filter: describeSourcedVia(sourceFilter) } : {}),
      pipeline_breakdown: Array.from(breakdown.values()).sort((a, b) => b.deals - a.deals),
      deals: rows,
    };
    return textResult(payload, payload as unknown as Record<string, unknown>);
  },
});
