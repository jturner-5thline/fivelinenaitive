import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser, requireAuth, textResult, errorResult, withStageLabels, resolveStageInput } from "../supabase";
import { isBlankNote, toHtml, writeDealStatusNote } from "../statusNotes";
import { DEAL_STATUS_CHOICES, STATUS_NOTE_REQUIRED, resolveDealStatus } from "../dealStatus";
import { runLifecycleFollowUp } from "../../deals/lifecycleFollowUpCore";
import { sendCreatedTaskToAsana } from "../asanaTaskSync";
import { closingDateBlocksUpdate } from "../closingDateCheck";
import { dealOptionList, distressedFieldsIn, loadDealSettings, presentDealRow, saleTypeToStorage, validateDealOption } from "../dealFieldOptions";

const ddDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date (YYYY-MM-DD).");
import { closestMatches } from "../fieldOptions";
import { loadWorkspaceDealTypes } from "../dealTypeFilter";
import { applyDealTypeChanges, planDealTypeChange, resolveDealTypeList, dealTypeListSchema, dealTypeUpdatesSchema, runBulkDealTypeUpdate } from "../dealTypeWrites";
import { parseStoredDealTypes } from "../dealTypeFilter";
import { isChannelPartnerMissing } from "../../crm/companyReuse";

export default defineTool({
  name: "update_deal",
  title: "Update deal",
  description:
    "Update a deal's stage, status and/or high-level fields (value, closing_date, deal_owner, manager, narrative, is_flagged, flag_notes, notes = the Status Note box, replaced). Optional status sets the deal status: on-track, at-risk, off-track, on-hold, archived or null to clear (display labels such as \"On Track\" are accepted, any case). A change of status REQUIRES a fresh notes value in the same call, explaining the change; passing the current status again changes nothing and needs no note. Status, note and every other field in that call are saved together or not at all, and the old and new status are written to the deal activity and audit log. As in the app: Off Track clears the closing dates on Active Deals; leaving Off Track may require closing_date (pass it in the same call); archived or on-hold clears the due dates on the deal's open tasks, dismisses its notifications and, for 5th Line deals, creates one \"Follow Up on [deal]\" task (due in 30 days on-hold, 60 archived) assigned to the deal owner, or to you when the owner cannot be matched to one user; it is sent to Asana like other new tasks and reported in follow_up_task, and an already open follow-up is re-dated instead. Optional deal_type sets the Deal Type (array of ids or labels from list_field_options deals.deal_type, case-insensitive; unknown values are rejected with the valid list); deal_type_mode replace (default) stores exactly that list ([] clears), add merges into the current types; the old and new values are written to the deal activity and audit log and the response returns deal_type as an array of ids (use bulk_set_deal_types for many deals). Bulk through this tool: pass deal_type_updates (array or JSON string of up to 200 { deal_id, deal_type, mode }) to run the same operation as bulk_set_deal_types; dry_run then defaults to TRUE, the top-level deal_id is ignored (pass the first deal's id), only Deal Types change and every other argument is ignored, and the result is the compact bulk result (summary counts plus one short row per item: deal_id, company, old_deal_type, new_deal_type, status, error), or counts plus failed rows with response_mode summary. response_mode summary on a normal single-deal call returns only id, company, pipeline_name, stage_label, status, deal_type, deal_type_change and follow_up_task instead of the whole record (full, the default). Optional channel_partner_id links (or with null, unlinks) the channel partner that brought the deal; when the deal has no intro person yet, the partner's primary contact becomes referred_by_contact_id and the partner's company becomes referred_by_crm_company_id (recorded in the deal audit log as automatic). Optional sourced_via corrects the lead source (workspace Sourced Via option, case-insensitive; e.g. a deal mislabeled Referral can be set to Channel Partner), referred_by_contact_id / referral_source_contact_id set or fix the person who made the intro (a contact in the deal's workspace; null clears) and referred_by sets or clears the referral source display name (deals with a referred_by name count in Referral Source tiers); referred_by_crm_company_id sets a same-workspace referring company (null clears); setting an intro contact defaults its company when empty, regardless of sourced_via. Optional counted_as_referral sets the \"Counted as referral\" override (true = Yes, false = No, null = Auto, which follows Sourced Via: Referral or Channel Partner count); it overrides Sourced Via in every referral and partner metric and only Partner Rules admins may change it. Each of these changes is written to the deal audit log with old and new values. The returned deal carries channel_partner_missing: true when Sourced Via is Channel Partner but no partner is linked. Optional crm_company_id links an accessible CRM company in the same workspace, with atomic MCP deal activity and no-op identical retries. Optional pipeline_id requires stage (id or display label) from the accessible target pipeline in the same workspace; pipeline and stage update atomically with history and activity. Only fields you pass are changed; omitted new fields retain existing behavior. Distressed Debt deals also accept dd_sale_type (multi-select array; a single string is also accepted), dd_principal, dd_expected_price, dd_credit_bid, dd_bid_deadline, dd_auction_date, dd_close_deadline, dd_intermediary_name (Sale Agent), dd_intermediary_contact_id (Sale Agent Contact, same workspace), dd_total_debt, dd_default_status, dd_asking_price, dd_arr, dd_net_retention, dd_ebitda, dd_months_of_cash and success_fee_percent (Our Fee; null clears; all rejected on deals outside that pipeline; each change is written to the deal audit log). Returns the updated deal with crm_company_id, pipeline_id, pipeline_name, stage and stage_label. Requires user approval.",
  inputSchema: {
    deal_id: z.string().uuid(),
    crm_company_id: z.string().uuid().optional().describe("Accessible CRM company UUID in this deal's workspace; only sets deals.crm_company_id."),
    pipeline_id: z.string().uuid().optional().describe("Target pipeline UUID. Requires stage in the same call, resolved only against this pipeline's stages."),
    stage: z.string().trim().min(1).max(100).optional().describe("Stage id or the stage display label from the deal's pipeline; labels are resolved to the correct id."),
    value: z.number().nonnegative().optional().describe("Deal Size in dollars; called Total Claim on Distressed Debt deals (never used for their fee)."),
    closing_date: z.string().nullable().optional().describe("ISO date, or null to clear. Required (and cannot be cleared) on Active Deals from Proposal Issued onwards, except paused/on hold and closed stages. Off Track deals are exempt in every stage."),
    deal_owner: z.string().trim().max(200).optional(),
    manager: z.string().trim().max(200).optional(),
    narrative: z.string().max(20000).optional(),
    is_flagged: z.boolean().optional(),
    flag_notes: z.string().max(2000).nullable().optional(),
    notes: z.string().trim().min(1).max(2000).optional().describe("Replaces the Status Note text; previous note is archived and the change is logged. Required when status changes. Use add_deal_status_note to prepend."),
    status: z.string().trim().max(40).nullable().optional().describe(`Deal status: ${DEAL_STATUS_CHOICES}. Display labels are accepted, any case. A change requires a fresh notes value in the same call.`),
    // Distressed Debt pipeline fields: only for deals in that pipeline; null clears; each change is written to the deal audit log.
    dd_sale_type: z.union([z.string().trim().min(1).max(60), z.array(z.string().trim().min(1).max(60)).max(10)]).nullable().optional().describe("Sale Type, multi-select: an array of options (list_field_options deals.dd_sale_type); a single string is also accepted. null or [] clears. Returned as an array."),
    dd_total_debt: z.number().nonnegative().nullable().optional().describe("Total Debt in dollars."),
    dd_default_status: z.string().trim().min(1).max(60).nullable().optional().describe("Default Status (list_field_options deals.dd_default_status)."),
    dd_asking_price: z.number().nonnegative().nullable().optional().describe("Asking Price / Expected Recovery in dollars."),
    dd_arr: z.number().nonnegative().nullable().optional().describe("Revenue / ARR in dollars."),
    dd_net_retention: z.number().min(0).max(1000).nullable().optional().describe("Net Retention in percentage points (105 = 105%)."),
    dd_ebitda: z.number().min(-1e12).max(1e12).nullable().optional().describe("EBITDA / Burn in dollars; negative = cash burn."),
    dd_months_of_cash: z.number().min(0).max(1000).nullable().optional().describe("Months of Cash."),
    dd_principal: z.number().nonnegative().nullable().optional().describe("Principal in dollars."),
    dd_expected_price: z.number().nonnegative().nullable().optional().describe("Expected Price in dollars. Our Fee is charged on this (else on dd_credit_bid); with neither set the expected fee is TBD."),
    dd_credit_bid: z.number().nonnegative().nullable().optional().describe("Lender Credit Bid in dollars."),
    dd_bid_deadline: ddDate.nullable().optional().describe("Bid Deadline (YYYY-MM-DD)."),
    dd_auction_date: ddDate.nullable().optional().describe("Auction Date (YYYY-MM-DD)."),
    dd_close_deadline: ddDate.nullable().optional().describe("Close Deadline (YYYY-MM-DD)."),
    dd_intermediary_name: z.string().trim().min(1).max(300).nullable().optional().describe("Sale Agent name."),
    dd_intermediary_contact_id: z.string().uuid().nullable().optional().describe("Sale Agent Contact: a contact in the deal's workspace (search_contacts); null clears."),
    channel_partner_id: z.string().uuid().nullable().optional().describe("Channel partner that brought the deal (list_channel_partners), same workspace; null clears. Does not change sourced_via."),
    sourced_via: z.string().trim().min(1).max(120).optional().describe("Sourced Via (list_field_options deals.sourced_via), case-insensitive. Audited."),
    counted_as_referral: z.boolean().nullable().optional().describe("Counted as referral: true = Yes, false = No, null = Auto (follow Sourced Via: Referral or Channel Partner count). Overrides Sourced Via in all referral and partner metrics. Only Partner Rules admins can change it; audited."),
    referred_by_contact_id: z.string().uuid().nullable().optional().describe("Contact who made the intro; must be in the deal's workspace. null clears."),
    referral_source_contact_id: z.string().uuid().nullable().optional().describe("Referral source contact; must be in the deal's workspace. null clears."),
    referred_by_crm_company_id: z.string().uuid().nullable().optional().describe("Referring CRM company in this deal’s workspace; null clears. Setting an intro contact defaults its company only when the referring company is empty. Changes are audited."),
    referred_by: z.string().trim().max(200).nullable().optional().describe("Referral source display name; null clears it (the deal then no longer counts in Referral Source tiers)."),
    deal_type: dealTypeListSchema.optional().describe('Deal Type ids or labels, e.g. ["abl","Growth Capital"]. Replaces the deal\'s types unless deal_type_mode is "add"; [] with "replace" clears. Omit to leave unchanged.'),
    deal_type_mode: z.enum(["replace", "add"]).optional().describe('"replace" (default) or "add" (merge without duplicates). Only with deal_type.'),
    success_fee_percent: z.number().min(0).max(100).nullable().optional().describe("Our Fee in percentage points (3 = 3%). Distressed Debt deals only; null clears; logged in the deal audit log."),
    deal_type_updates: dealTypeUpdatesSchema.optional().describe('Bulk Deal Type changes: 1 to 200 items, each { deal_id, deal_type, mode }, as an array or a JSON string. When present, only Deal Types change, deal_id and all other fields are ignored, and dry_run defaults to true.'),
    dry_run: z.boolean().optional().describe("Only used with deal_type_updates: true (default) previews, false saves. No effect on a single-deal call."),
    response_mode: z.enum(["full", "summary"]).optional().describe('"full" (default) returns the whole deal; "summary" returns id, company, pipeline_name, stage_label, status, deal_type and deal_type_change. With deal_type_updates: "summary" = counts plus failed rows only.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: async (input, ctx) => {
    const authErr = requireAuth(ctx);
    if (authErr) return authErr;
    const { deal_id, pipeline_id, crm_company_id, notes, status: statusInput, deal_type, deal_type_mode, deal_type_updates, dry_run, response_mode, ...rest } = input;
    // Bulk route: the same operation as bulk_set_deal_types, reachable by clients that only know update_deal.
    if (deal_type_updates !== undefined) {
      try {
        const out = await runBulkDealTypeUpdate(supabaseForUser(ctx), ctx.getUserId(), deal_type_updates, { dry_run: dry_run ?? true, response_mode: response_mode === "summary" ? "summary" : "compact", source: "mcp update_deal" });
        const ignored = [...Object.entries(rest).filter(([, v]) => v !== undefined).map(([k]) => k), ...(pipeline_id !== undefined ? ["pipeline_id"] : []), ...(crm_company_id !== undefined ? ["crm_company_id"] : []), ...(notes !== undefined ? ["notes"] : []), ...(statusInput !== undefined ? ["status"] : []), ...(deal_type !== undefined ? ["deal_type"] : []), ...(deal_type_mode !== undefined ? ["deal_type_mode"] : [])];
        const payload = ignored.length ? { ...out, ignored_fields: ignored } : out;
        return textResult(payload, { summary: out.summary });
      } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
    }
    if (deal_type_mode !== undefined && deal_type === undefined) return errorResult("deal_type_mode requires deal_type.");
    if (pipeline_id !== undefined && input.stage === undefined) return errorResult("stage is required when pipeline_id is passed.");
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) patch[k] = v;
    if (Object.keys(patch).length === 0 && notes === undefined && statusInput === undefined && crm_company_id === undefined && deal_type === undefined) return errorResult("No fields to update.");
    const sb = supabaseForUser(ctx);
    // A real status change takes its own all-or-nothing save below; the current status passed again is ignored.
    let statusChange: { next: string | null; before: Record<string, string | null> } | null = null;
    if (statusInput !== undefined) {
      const resolved = resolveDealStatus(statusInput);
      if ("error" in resolved) return errorResult(resolved.error);
      const { data: before, error } = await sb.from("deals").select("company, company_id, pipeline_id, status, deal_owner").eq("id", deal_id).maybeSingle();
      if (error) return errorResult(error.message);
      if (!before) return errorResult("Deal not found or you do not have permission to update it.");
      if ((before.status || null) !== resolved.status) {
        if (isBlankNote(notes)) return errorResult(STATUS_NOTE_REQUIRED);
        statusChange = { next: resolved.status, before };
      }
    }
    // Checked before any write: this call saves notes, types and links separately from the stage.
    if (input.stage !== undefined || input.closing_date !== undefined || statusChange) {
      try {
        const refused = await closingDateBlocksUpdate(sb, deal_id, { pipeline_id, stage: input.stage, closing_date: input.closing_date, status: statusChange ? statusChange.next : undefined });
        if (refused) return errorResult(refused);
      } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
    }
    // Deal Type: validated against the workspace list before anything is written, saved after the other checks pass.
    let typeChange: { ids: string[]; changed: boolean; note?: string } | null = null;
    let typeWrite: { expected: string | null; stored: string | null } | null = null;
    if (deal_type !== undefined) {
      let types;
      try { types = await loadWorkspaceDealTypes(sb, ctx.getUserId()); } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
      const resolved = resolveDealTypeList(deal_type, types);
      if ("error" in resolved) return errorResult(resolved.error);
      const { data: current, error } = await sb.from("deals").select("deal_type").eq("id", deal_id).maybeSingle();
      if (error) return errorResult(error.message);
      if (!current) return errorResult("Deal not found or you do not have permission to update it.");
      const raw = (current as { deal_type?: string | null }).deal_type ?? null;
      const plan = planDealTypeChange(raw, resolved.ids, deal_type_mode ?? "replace", types);
      typeChange = { ids: plan.next, changed: plan.changed, note: plan.note };
      if (plan.changed) typeWrite = { expected: raw, stored: plan.stored };
    }
    const saveDealType = async (): Promise<string | null> => {
      if (!typeWrite) return null;
      try {
        const res = (await applyDealTypeChanges(sb, [{ deal_id, expected: typeWrite.expected, deal_type: typeWrite.stored }], "mcp update_deal")).get(deal_id);
        if (!res || res.status === "error") return res?.error ?? "Deal Type was not saved.";
        return null;
      } catch (e) { return e instanceof Error ? e.message : String(e); }
    };
    // Adds the resulting Deal Type (array of ids) to the returned deal when deal_type was passed.
    const withDealType = <T extends Record<string, unknown>>(rowIn: T): T & { channel_partner_missing?: boolean } => {
      const row0 = presentDealRow(rowIn);
      const row = "sourced_via" in row0 && "channel_partner_id" in row0 ? { ...row0, channel_partner_missing: isChannelPartnerMissing(row0 as { sourced_via?: string | null; channel_partner_id?: string | null }) } : row0;
      return typeChange ? { ...row, deal_type: typeChange.ids, deal_type_change: { status: typeChange.changed ? "changed" : "no_change", ...(typeChange.note ? { note: typeChange.note } : {}) } } : row;
    };
    // Set by a status change that calls for a follow-up task.
    let followUp: Record<string, unknown> | null = null;
    // Final response: the whole deal ("full", default) or the short summary row.
    const finish = async (row: Record<string, unknown>) => {
      const full = { ...withDealType(row), ...(followUp ? { follow_up_task: followUp } : {}) };
      if (response_mode !== "summary") return textResult(full, { deal_id });
      let labelled = full as Record<string, unknown> & { stage?: string | null; pipeline_id?: string | null };
      if (labelled.pipeline_name === undefined || labelled.stage_label === undefined) [labelled] = await withStageLabels(sb, [labelled]);
      let dealTypes: unknown = labelled.deal_type;
      if (!typeChange) {
        try { dealTypes = parseStoredDealTypes(labelled.deal_type, await loadWorkspaceDealTypes(sb, ctx.getUserId())); } catch { /* keep the stored value */ }
      }
      return textResult({
        id: labelled.id ?? deal_id, company: labelled.company ?? null, pipeline_name: labelled.pipeline_name ?? null, stage_label: labelled.stage_label ?? null, status: labelled.status ?? null,
        deal_type: dealTypes ?? null, ...(labelled.deal_type_change ? { deal_type_change: labelled.deal_type_change } : {}),
        ...(followUp ? { follow_up_task: followUp } : {}),
      }, { deal_id });
    };
    // Distressed Debt fields: validated against the deal's class and the option lists, then
    // written with a plain caller-scoped update (the audit trigger logs each change).
    const ddKeys = [...distressedFieldsIn(patch), ...(patch.success_fee_percent !== undefined ? ["success_fee_percent"] : [])];
    if (ddKeys.length) {
      const { data: current, error } = await sb.from("deals").select("deal_class").eq("id", deal_id).maybeSingle();
      if (error) return errorResult(error.message);
      if (!current) return errorResult("Deal not found or you do not have permission to update it.");
      if ((current as { deal_class?: string | null }).deal_class !== "distressed") {
        return errorResult(`These fields are only available for deals in the Distressed Debt pipeline: ${ddKeys.join(", ")}.`);
      }
      for (const field of ["dd_sale_type", "dd_default_status"] as const) {
        if (patch[field] === undefined || patch[field] === null) continue;
        const res = validateDealOption(field, patch[field], dealOptionList(field, null), false, closestMatches);
        if (res.error) return errorResult(`${field}: "${res.error.invalid.join(", ")}" is not an allowed value. Allowed: ${dealOptionList(field, null).values.join(", ")}.`);
        patch[field] = res.value;
      }
      if (typeof patch.dd_intermediary_contact_id === "string") {
        const { data: dealRow, error: wsErr } = await sb.from("deals").select("company_id").eq("id", deal_id).maybeSingle();
        if (wsErr) return errorResult(wsErr.message);
        const { data: agent, error: agentErr } = await sb.from("contacts").select("id")
          .eq("id", patch.dd_intermediary_contact_id).eq("org_company_id", (dealRow as { company_id?: string | null } | null)?.company_id ?? "").maybeSingle();
        if (agentErr) return errorResult(agentErr.message);
        if (!agent) return errorResult("dd_intermediary_contact_id: contact not found in this deal's workspace (see search_contacts).");
      }
      // Sale Type is stored as a list in its own column.
      saleTypeToStorage(patch);
      ddKeys.splice(0, ddKeys.length, ...distressedFieldsIn(patch), ...(patch.success_fee_percent !== undefined ? ["success_fee_percent"] : []));
      // The pipeline / company routines accept a fixed field list, so these go in their own update first.
      if (!statusChange && (crm_company_id !== undefined || pipeline_id !== undefined)) {
        const ddPatch: Record<string, unknown> = {};
        for (const k of ddKeys) { ddPatch[k] = patch[k]; delete patch[k]; }
        const { data: saved, error: ddErr } = await sb.from("deals").update(ddPatch).eq("id", deal_id).select("id").maybeSingle();
        if (ddErr) return errorResult(ddErr.message);
        if (!saved) return errorResult("Deal not found or you do not have permission to update it.");
      }
    }
    const typeErr = statusChange ? null : await saveDealType();
    if (typeErr) return errorResult(`Deal Type was not saved, and nothing else was changed: ${typeErr}`);
    // Source and intro links (channel partner, Sourced Via, intro contacts, referral name): one caller-scoped
    // update of their own, because the pipeline / company routines accept a fixed field list. The deals
    // audit trigger records every change; the partner trigger fills the intro person when it is empty.
    const linkKeys = ["channel_partner_id", "sourced_via", "referred_by_contact_id", "referral_source_contact_id", "referred_by_crm_company_id", "referred_by", "counted_as_referral"] as const;
    const linkPatch: Record<string, unknown> = {};
    for (const k of linkKeys) if (patch[k] !== undefined) { linkPatch[k] = patch[k]; delete patch[k]; }
    if (Object.keys(linkPatch).length) {
      const { data: current, error: curErr } = await sb.from("deals").select("company_id").eq("id", deal_id).maybeSingle();
      if (curErr) return errorResult(curErr.message);
      if (!current) return errorResult("Deal not found or you do not have permission to update it.");
      const workspaceId = (current as { company_id?: string | null }).company_id ?? null;
      if (typeof linkPatch.channel_partner_id === "string") {
        const { data: cp, error } = await sb.from("channel_partners").select("id").eq("id", linkPatch.channel_partner_id).maybeSingle();
        if (error) return errorResult(error.message);
        if (!cp) return errorResult("Channel partner not found in your workspace (see list_channel_partners).");
      }
      for (const k of ["referred_by_contact_id", "referral_source_contact_id"] as const) {
        if (typeof linkPatch[k] !== "string") continue;
        let cq = sb.from("contacts").select("id").eq("id", linkPatch[k] as string);
        if (workspaceId) cq = cq.eq("org_company_id", workspaceId);
        const { data: c, error } = await cq.maybeSingle();
        if (error) return errorResult(error.message);
        if (!c) return errorResult(`${k}: contact not found in this deal's workspace (see search_contacts).`);
      }
      if (typeof linkPatch.referred_by_crm_company_id === "string") {
        const { data: company, error } = await sb.from("crm_companies").select("id")
          .eq("id", linkPatch.referred_by_crm_company_id).eq("org_company_id", workspaceId).maybeSingle();
        if (error) return errorResult(error.message);
        if (!company) return errorResult("referred_by_crm_company_id: company not found in this deal's workspace (see search_companies).");
      }
      if (typeof linkPatch.sourced_via === "string") {
        let options: string[];
        try { options = dealOptionList("sourced_via", await loadDealSettings(sb, workspaceId)).values; } catch (e) { return errorResult(e instanceof Error ? e.message : String(e)); }
        const match = options.find((o) => o.toLowerCase() === (linkPatch.sourced_via as string).toLowerCase());
        if (!match) return errorResult(`sourced_via: "${linkPatch.sourced_via}" is not a Sourced Via option. Allowed: ${options.join(", ")}.`);
        linkPatch.sourced_via = match;
      }
      if (statusChange) Object.assign(patch, linkPatch);
      else {
        const { data: saved, error } = await sb.from("deals").update(linkPatch).eq("id", deal_id).select("id").maybeSingle();
        if (error) return errorResult(error.message);
        if (!saved) return errorResult("Deal not found or you do not have permission to update it.");
      }
    }
    if (statusChange) {
      const { next, before } = statusChange;
      if (crm_company_id !== undefined) patch.crm_company_id = crm_company_id;
      if (pipeline_id === undefined && typeof patch.stage === "string") patch.stage = await resolveStageInput(sb, before.pipeline_id, patch.stage);
      // One transaction: status, note, stage / pipeline / company and every other field, or nothing.
      const { data, error } = await sb.rpc("mcp_update_deal_status", {
        p_deal_id: deal_id, p_status: next, p_note: toHtml(notes as string), p_pipeline_id: pipeline_id ?? null, p_patch: patch,
        p_deal_type: typeWrite ? { expected: typeWrite.expected, deal_type: typeWrite.stored } : null,
      });
      if (error) return errorResult(error.message);
      if (!data) return errorResult("Deal not found or you do not have permission to update it.");
      // The same follow-up the app runs after a status change. A failure here never undoes the save.
      try {
        const outcome = await runLifecycleFollowUp(sb, {
          dealId: deal_id, dealName: before.company || "", currentUserId: ctx.getUserId(), companyId: before.company_id,
          dealOwner: (patch.deal_owner as string | undefined) ?? before.deal_owner ?? null,
          previousStatus: before.status, nextStatus: data.status,
          previousPipelineId: before.pipeline_id, nextPipelineId: data.pipeline_id,
        });
        if (outcome?.action === "failed") followUp = { action: "failed", error: outcome.error };
        else if (outcome) {
          const { task } = outcome;
          followUp = { action: outcome.action, task_id: task.id, title: task.title, due_date: task.due_date, assigned_to: task.assigned_to, owner_matched: outcome.ownerMatched };
          if (outcome.action === "created") followUp.asana = await sendCreatedTaskToAsana(sb, task, ctx.getUserId());
        }
      } catch (e) {
        console.error("[update_deal] lifecycle follow-up failed", e);
        followUp = { action: "failed", error: e instanceof Error ? e.message : String(e) };
      }
      const [updated] = await withStageLabels(sb, [data]);
      return finish(updated);
    }
    if (crm_company_id !== undefined) {
      if (pipeline_id === undefined && typeof patch.stage === "string") {
        const { data: current, error } = await sb.from("deals").select("pipeline_id").eq("id", deal_id).maybeSingle();
        if (error) return errorResult(error.message);
        if (!current) return errorResult("Deal not found or you do not have permission to update it.");
        patch.stage = await resolveStageInput(sb, current.pipeline_id, patch.stage);
      }
      const { data, error } = await sb.rpc("mcp_update_deal_company", {
        p_deal_id: deal_id, p_crm_company_id: crm_company_id, p_pipeline_id: pipeline_id ?? null, p_patch: patch,
      });
      if (error) return errorResult(error.message);
      if (!data) return errorResult("Deal not found or you do not have permission to update it.");
      let result = data;
      if (notes !== undefined && data.notes !== notes) {
        const res = await writeDealStatusNote(sb, ctx, deal_id, notes, "replace", "mcp update_deal");
        if ("error" in res) return errorResult(`Deal updated, but Status Note update failed: ${res.error}`);
        result = { ...data, notes: res.notes, notes_updated_at: res.notes_updated_at };
      }
      const [updated] = await withStageLabels(sb, [result]);
      return finish(updated);
    }
    if (pipeline_id !== undefined) {
      const { data, error } = await sb.rpc("mcp_update_deal_pipeline", {
        p_deal_id: deal_id,
        p_pipeline_id: pipeline_id,
        p_patch: patch,
      });
      if (error) return errorResult(error.message);
      if (!data) return errorResult("Deal not found or you do not have permission to update it.");
      if (notes !== undefined) {
        const res = await writeDealStatusNote(sb, ctx, deal_id, notes, "replace", "mcp update_deal");
        if ("error" in res) return errorResult(`Pipeline/stage updated, but Status Note update failed: ${res.error}`);
        return finish({ ...data, notes: res.notes, notes_updated_at: res.notes_updated_at });
      }
      return finish(data);
    }
    if (notes !== undefined) {
      const res = await writeDealStatusNote(sb, ctx, deal_id, notes, "replace", "mcp update_deal");
      if ("error" in res) return errorResult(res.error);
    }
    if (typeof patch.stage === "string") {
      const { data: current } = await sb.from("deals").select("pipeline_id").eq("id", deal_id).maybeSingle();
      patch.stage = await resolveStageInput(sb, (current as { pipeline_id?: string | null } | null)?.pipeline_id, patch.stage);
    }
    const q = Object.keys(patch).length
      ? sb.from("deals").update(patch).eq("id", deal_id).select().maybeSingle()
      : sb.from("deals").select().eq("id", deal_id).maybeSingle();
    const { data, error } = await q;
    if (error) return errorResult(error.message);
    if (!data) return errorResult("Deal not found or you do not have permission to update it.");
    const [updated] = await withStageLabels(sb, [data as Record<string, unknown> & { stage?: string | null; pipeline_id?: string | null }]);
    return finish(updated);
  },
});
