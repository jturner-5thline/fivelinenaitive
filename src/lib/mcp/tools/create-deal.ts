import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult, withStageLabels } from "../supabase";
import { callerCompanyId } from "../channelPartners";
import { ensureDealCompany, findExistingCompany, isChannelPartnerMissing } from "../../crm/companyReuse";
import { presentDealRow } from "../dealFieldOptions";
import { DATABASE_SIDE_EFFECTS, prepareCreateDeal, runPostCreateEffects, type CreateDealInput } from "../dealCreate";

const uuid = z.string().uuid();
const text = (max: number) => z.string().trim().max(max);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Use an ISO date (YYYY-MM-DD).");
const money = z.number().nonnegative().max(1e12);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date (YYYY-MM-DD).");

export default defineTool({
  name: "create_deal",
  title: "Create deal",
  description:
    "Create a NEW deal exactly as the app's Create Deal form does: same defaults (Active pipeline, the workspace default stage or the pipeline's first stage), the same default milestones, Outstanding Items and data-room checklists (Distressed Debt deals instead get no milestones, need no deal_type and always start with the Distressed Debt Needs List + Q&A items), workflows, HubSpot sync, notifications and webhooks. dry_run defaults to TRUE and returns the exact row, milestones, stage history, links and side effects without saving or notifying anyone; call again with dry_run:false after the user approves. Refuses when a deal with the same company name or alias exists (returns the matches) unless allow_duplicate:true. Pass idempotency_key so retries return the first result instead of creating twice. Option fields are validated against list_field_options (deals.*) with closest-match suggestions; allow_new_options:true saves an unlisted value for workspace-configurable lists without changing the list. Workspace and owner come from the signed-in user. Client contacts must already exist (create_contact first). Use update_deal for existing deals. Requires user approval.",
  inputSchema: {
    company: z.string().trim().min(1).max(300).describe("Deal / client company name (the deal title)."),
    pipeline_id: uuid.optional().describe("Pipeline UUID (list_pipelines). Default: the workspace default (Active) pipeline."),
    stage: z.string().trim().min(1).max(100).optional().describe("Stage id or display label within the chosen pipeline. Default: workspace default stage, else the pipeline's first stage."),
    value: money.optional().describe("Deal amount in dollars (the form requires a non-zero amount). On Distressed Debt deals this is Total Claim and is never used for the fee."),
    status: z.string().trim().max(40).nullable().optional().describe("Deal status id or label (list_field_options deals.status); omit or null = No status."),
    deal_type: z.array(z.string().trim().min(1).max(100)).max(20).optional().describe("Deal Type ids or labels (deals.deal_type). Drives the default checklists."),
    engagement_type: text(100).optional().describe("Engagement id or label (deals.engagement_type). Default: first workspace option."),
    sourced_via: text(120).optional().describe("Sourced Via (deals.sourced_via). Defaults to Referral when a referral source is given."),
    business_model: text(120).optional().describe("Business Model (deals.business_model)."),
    exclusivity: text(40).nullable().optional().describe("exclusive, non-exclusive or modified-exclusive (labels accepted)."),
    deal_class: z.enum(["standard", "naitive", "finserv", "distressed"]).optional().describe("Default standard; distressed is required in, and only allowed in, the Distressed Debt pipeline."),
    deal_owner: text(200).optional().describe("Deal Owner name or email; stored with the same label the form uses."),
    deal_owner_user_id: uuid.optional().describe("Deal Owner workspace user id (list_workspace_users)."),
    manager: text(200).optional().describe("Deal Manager name or email."),
    analyst: text(200).optional(),
    notes: z.string().trim().min(1).max(2000).optional().describe("Initial Status Note (the form requires one)."),
    narrative: z.string().max(20000).optional(),
    referred_by: text(200).optional().describe("Referral source display name (filled from referred_by_contact_id when omitted)."),
    referred_by_contact_id: uuid.optional().describe("CRM contact who referred the deal / made the intro. When omitted and channel_partner_id is given, defaults to that partner's primary contact (and referred_by_crm_company_id to the partner's company)."),
    referred_by_crm_company_id: uuid.nullable().optional().describe("Referring CRM company in the same workspace; null leaves it empty unless an intro contact supplies a company. When omitted, defaults to the intro contact’s company for any Sourced Via."),
    referral_source_id: uuid.optional(),
    referral_source_contact_id: uuid.optional(),
    channel_partner_id: uuid.optional().describe("Channel partner that brought the deal (list_channel_partners). Defaults sourced_via to Channel Partner when sourced_via is omitted."),
    crm_company_id: uuid.optional().describe("CRM company to link (same workspace). When omitted, the client company is found by company_url domain, then by the deal name, and created only when nothing matches; see client_company in the result."),
    company_url: text(500).optional(),
    contact: text(200).optional().describe("Primary contact name (defaults to the first client contact)."),
    contact_info: text(300).optional(),
    contact_email: text(300).optional(),
    contact_title: text(200).optional(),
    client_contacts: z.array(z.object({
      contact_id: uuid.optional(),
      email: z.string().trim().email().optional(),
      role: text(100).optional(),
    }).strict()).max(25).optional().describe("Existing CRM contacts to link as client contacts (by contact_id or email). Never creates contacts."),
    aliases: z.array(z.string().trim().min(1).max(200)).max(25).optional().describe("Alternate names for meeting/email matching."),
    claap_meeting_id: uuid.optional().describe("Claap meeting to link to the new deal (organizer/admin permission applies)."),
    retainer_fee: money.optional(),
    milestone_fee: money.optional(),
    success_fee_percent: z.number().min(0).max(100).optional().describe("Percentage points (2.5 = 2.5%)."),
    success_fee_minimum: money.nullable().optional(),
    pre_signing_hours: z.number().min(0).max(100000).optional(),
    post_signing_hours: z.number().min(0).max(100000).optional(),
    closing_date: isoDate.nullable().optional().describe("Required on Active Deals from Proposal Issued onwards, except paused/on hold and closed stages, and status off-track. An off-track Active Deals deal is saved with no closing or projected close date (values sent are recorded in its audit log)."),
    projected_close_date: isoDate.nullable().optional(),
    is_flagged: z.boolean().optional(),
    flag_notes: z.string().max(2000).nullable().optional(),
    on_hold: z.boolean().optional(),
    current_lender_id: uuid.optional().describe("Current funding source (master_lenders id)."),
    tags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
    // FinServ pipeline fields
    client_type: text(100).optional(),
    opportunity_type: text(100).optional(),
    services_offered: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
    fee_type: text(100).optional(),
    mrr: money.optional(),
    one_time_revenue: money.optional(),
    contract_start_date: isoDate.nullable().optional(),
    contract_end_date: isoDate.nullable().optional(),
    lead_source: text(100).optional(),
    // naitive pipeline fields
    icp_category: text(100).optional(),
    prospect_type: text(100).optional(),
    owned_by: text(100).optional(),
    next_step: text(1000).optional(),
    next_step_date: isoDate.nullable().optional(),
    dm_present: text(40).optional(),
    dm_name: text(200).optional(),
    outcome: text(100).optional(),
    why_not_moving_forward: z.array(z.string().trim().min(1).max(100)).max(3).optional(),
    pain_points_confirmed: z.string().max(5000).optional(),
    objections_raised: z.string().max(5000).optional(),
    competitors_mentioned: z.string().max(2000).optional(),
    key_signal: z.string().max(2000).optional(),
    product_gap_flagged: z.string().max(2000).optional(),
    // Distressed Debt pipeline fields (only accepted for deals in that pipeline)
    dd_sale_type: z.union([z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(60)).max(10)]).nullable().optional().describe("Sale Type, multi-select: an array of options (list_field_options deals.dd_sale_type); a single string is also accepted. null or [] clears. Returned as an array."),
    dd_total_debt: money.nullable().optional().describe("Total Debt in dollars."),
    dd_default_status: text(60).nullable().optional().describe("Default Status (list_field_options deals.dd_default_status)."),
    dd_asking_price: money.nullable().optional().describe("Asking Price / Expected Recovery in dollars."),
    dd_arr: money.nullable().optional().describe("Revenue / ARR in dollars."),
    dd_net_retention: z.number().min(0).max(1000).nullable().optional().describe("Net Retention in percentage points (105 = 105%)."),
    dd_ebitda: z.number().min(-1e12).max(1e12).nullable().optional().describe("EBITDA / Burn in dollars; negative = cash burn."),
    dd_months_of_cash: z.number().min(0).max(1000).nullable().optional().describe("Months of Cash."),
    dd_principal: money.nullable().optional().describe("Principal in dollars."),
    dd_expected_price: money.nullable().optional().describe("Expected Price in dollars. Our Fee is charged on this (else on dd_credit_bid); with neither set the expected fee is TBD."),
    dd_credit_bid: money.nullable().optional().describe("Lender Credit Bid in dollars."),
    dd_bid_deadline: isoDay.nullable().optional().describe("Bid Deadline (YYYY-MM-DD)."),
    dd_auction_date: isoDay.nullable().optional().describe("Auction Date (YYYY-MM-DD)."),
    dd_close_deadline: isoDay.nullable().optional().describe("Close Deadline (YYYY-MM-DD)."),
    dd_intermediary_name: z.string().trim().min(1).max(300).nullable().optional().describe("Sale Agent name."),
    dd_intermediary_contact_id: uuid.nullable().optional().describe("Sale Agent Contact: a contact in the deal's workspace (search_contacts); null clears."),
    // controls
    allow_new_options: z.boolean().optional().describe("Save values outside workspace-configurable option lists (list unchanged)."),
    allow_duplicate: z.boolean().optional().describe("Create even when a deal with the same name or alias exists."),
    idempotency_key: z.string().trim().min(1).max(200).optional().describe("Retry key; the same key returns the first create's result."),
    dry_run: z.boolean().optional().describe("Default true: preview only, nothing saved or sent."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  handler: async (input, ctx) => {
    const denied = requireAuth(ctx);
    if (denied) return denied;
    const userId = ctx.getUserId();
    if (!userId) return errorResult("Not authenticated");
    const dryRun = input.dry_run !== false;
    const sb = supabaseForUser(ctx);
    try {
      const companyId = await callerCompanyId(sb, userId);
      const { prepared, errors, optionErrors } = await prepareCreateDeal(sb, userId, input as CreateDealInput, companyId);
      if (!prepared) {
        return {
          content: [{ type: "text" as const, text: JSON.stringify({ created: false, error: "validation_failed", field_errors: errors ?? [], option_errors: optionErrors ?? [], hint: "Use list_field_options (deals.*), list_pipelines and list_workspace_users for valid values." }, null, 2) }],
          isError: true,
        };
      }
      const { data, error } = await sb.rpc("mcp_create_deal", {
        p_row: prepared.row,
        p_milestones: prepared.milestones,
        p_contacts: prepared.contacts,
        p_aliases: prepared.aliases,
        p_claap_meeting_id: input.claap_meeting_id ?? null,
        p_idempotency_key: input.idempotency_key ?? null,
        p_allow_duplicate: input.allow_duplicate ?? false,
        p_dry_run: dryRun,
        p_request: { tool: "create_deal", company: input.company, pipeline_id: prepared.pipeline.id, stage: prepared.stage.id },
      });
      if (error) return errorResult(error.message);
      const res = data as Record<string, unknown>;
      if (res.error === "duplicate_deal") {
        const dups = await withStageLabels(sb, (res.duplicates as Array<{ stage?: string | null; pipeline_id?: string | null }>) ?? []);
        return { content: [{ type: "text" as const, text: JSON.stringify({ ...res, duplicates: dups }, null, 2) }], isError: true };
      }
      const deal = res.deal as Record<string, unknown> | null;
      const base = {
        ...res,
        ...(deal ? { deal: presentDealRow(deal) } : {}),
        pipeline: prepared.pipeline,
        stage: prepared.stage,
        deal_types: prepared.dealTypes,
        warnings: prepared.warnings,
        database_side_effects: DATABASE_SIDE_EFFECTS,
      };
      if (res.idempotent_replay || dryRun || !deal) {
        // Preview of the client company step: which company would be reused, or that one would be created.
        let clientCompanyPlan: Record<string, unknown> | undefined;
        if (dryRun && !res.idempotent_replay && deal && !deal.crm_company_id) {
          const match = await findExistingCompany(sb, { name: input.company, website_url: input.company_url ?? null, orgId: companyId });
          clientCompanyPlan = match
            ? { action: "link_existing", reused_existing: true, crm_company_id: match.id, company_name: match.name, matched_on: match.matched_on }
            : { action: "create_and_link", reused_existing: false, company_name: input.company };
        }
        return textResult({
          ...base,
          ...(clientCompanyPlan ? { client_company_planned: clientCompanyPlan } : {}),
          ...(dryRun && !res.idempotent_replay ? {
            note: "Preview only: the deal was built inside a transaction and rolled back, so nothing was saved and no emails, webhooks, workflows or follow-ups were queued. The id and timestamps are illustrative.",
            post_create_effects_planned: ["user activity log", "new_deal workflows", "HubSpot deal sync", "Outstanding Items (Active Pipeline deal-type rounds)", "data-room checklist", "Outstanding Items (deal-type or Standard Checklist; Distressed Debt deals get only their Needs List + Q&A)", "Demo-tenant funding-source seed (Demo Access only)"],
          } : {}),
        }, { created: false, dry_run: dryRun, idempotent_replay: !!res.idempotent_replay, deal_id: (deal?.id as string) ?? (res.deal_id as string) ?? null });
      }
      const effects = await runPostCreateEffects(sb, userId, companyId, deal, prepared.dealTypes);
      // Every new deal gets a client company: reuse the one matching the website or name, else create it.
      let clientCompany: Record<string, unknown> | null = null;
      if (!deal.crm_company_id) {
        try {
          clientCompany = await ensureDealCompany(sb, { id: deal.id as string, name: deal.company as string, website: input.company_url ?? null }, { userId, orgId: companyId });
        } catch (e) {
          clientCompany = { status: "failed", error: e instanceof Error ? e.message : String(e) };
        }
      }
      const { data: fresh } = await sb.from("deals").select("*").eq("id", deal.id as string).maybeSingle();
      const [labeled] = await withStageLabels(sb, [(fresh ?? deal) as { stage?: string | null; pipeline_id?: string | null }]);
      const failed = effects.filter((e) => e.status === "failed");
      return textResult({
        ...base,
        deal: { ...presentDealRow(labeled as Record<string, unknown>), channel_partner_missing: isChannelPartnerMissing(labeled as { sourced_via?: string | null; channel_partner_id?: string | null }) },
        ...(clientCompany ? { client_company: clientCompany } : {}),
        post_create_effects: effects,
        ...(failed.length ? { partial_failure: `The deal was created, but ${failed.length} follow-on step(s) failed; the deal was kept. See post_create_effects.` } : {}),
      }, { created: true, dry_run: false, deal_id: deal.id as string, failed_effects: failed.length });
    } catch (e) {
      return errorResult(e instanceof Error ? e.message : String(e));
    }
  },
});
