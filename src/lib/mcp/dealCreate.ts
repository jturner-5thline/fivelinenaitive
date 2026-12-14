/**
 * create_deal: validation, payload building and post-create side effects.
 * Every side effect reuses the shared functions the Create Deal form calls
 * (src/lib/deals/*); the transactional part runs in the invoker
 * `mcp_create_deal` RPC.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildDefaultMilestoneRows, loadDefaultMilestones, autoPopulateOutstandingItemsWith, isActivePipelineWith, isFinalCreditItemsStage, populateDefaultChecklistWith, applyDefaultChecklistToOutstandingItemsWith } from "../deals/dealCreationDefaults";
import { dispatchWorkflows, invokeHubSpotCreateDeal } from "../deals/dealCreatedEffects";
import { DEMO_COMPANY_ID } from "../demoAccount";
import { seedDemoDealFundingSourcesWith } from "../deals/demoDealFundingSources";
import { insertUserActivity } from "../activityLogInsert";
import { closestMatches } from "./fieldOptions";
import { distressedFieldErrors, saleTypeToStorage, DEAL_OPTION_FIELDS, dealOptionList, loadDealSettings, validateDealOption, type DealOptionField, type DealSettings, type OptionFieldError } from "./dealFieldOptions";
import { NAITIVE_MAX_WHY_NOT } from "../../config/naitivePipelineOptions";
import { DISTRESSED_DEFAULT_FEE_PERCENT } from "../../config/pipelineFieldSchemas";
import { toHtml } from "./statusNotes";
import { DISTRESSED_ON_HOLD_STAGE_ID, isDistressedDebtPipeline } from "../distressedDebtPipeline";

const FIFTH_LINE_COMPANY_ID = "44556c46-9127-4b12-b14e-d6fee784afcf";

export type CreateDealInput = Record<string, unknown> & {
  company: string;
  pipeline_id?: string;
  stage?: string;
  deal_type?: string[];
  notes?: string;
  client_contacts?: Array<{ contact_id?: string; email?: string; role?: string }>;
  aliases?: string[];
  claap_meeting_id?: string;
  allow_new_options?: boolean;
  allow_duplicate?: boolean;
  idempotency_key?: string;
  dry_run?: boolean;
};

/** Tool-only keys that are not deal columns. */
const CONTROL_KEYS = new Set(["client_contacts", "aliases", "claap_meeting_id", "allow_new_options", "allow_duplicate", "idempotency_key", "dry_run"]);

export interface FieldError { field: string; value?: unknown; message: string; closest?: unknown[] }

type PipelineStage = { id: string; label: string };
interface PipelineRow { id: string; name: string; is_default: boolean | null; position: number | null; stages: unknown }
interface Member { user_id: string; label: string; email: string | null; names: string[] }

export interface PreparedDeal {
  companyId: string;
  pipeline: { id: string; name: string };
  stage: PipelineStage;
  row: Record<string, unknown>;
  dealTypes: string[];
  milestones: Array<{ title: string; due_date: string | null; position: number }>;
  contacts: Array<{ contact_id: string; role?: string }>;
  aliases: string[];
  warnings: string[];
}

const stagesOf = (p: PipelineRow): PipelineStage[] =>
  (Array.isArray(p.stages) ? (p.stages as Array<Record<string, unknown>>) : [])
    .filter((s) => s && typeof s.id === "string")
    .map((s) => ({ id: String(s.id), label: String(s.label ?? s.id) }));

/** Resolve the pipeline exactly like the form: chosen id, else the default ("Active Deals") pipeline, else the first by position. */
export function resolvePipeline(pipelines: PipelineRow[], requested: string | undefined): { pipeline?: PipelineRow; error?: FieldError } {
  if (requested) {
    const hit = pipelines.find((p) => p.id === requested);
    return hit ? { pipeline: hit } : { error: { field: "pipeline_id", value: requested, message: "Pipeline not found in your workspace.", closest: pipelines.map((p) => ({ id: p.id, name: p.name })) } };
  }
  const pipeline = pipelines.find((p) => p.is_default) ?? pipelines[0];
  return pipeline ? { pipeline } : { error: { field: "pipeline_id", message: "Your workspace has no deal pipelines." } };
}

/**
 * Resolve a stage id or display label ONLY within the chosen pipeline. Default
 * = the workspace default stage when it belongs to this pipeline, else the
 * pipeline's first stage (same as the Create Deal form).
 */
export function resolveStage(pipeline: PipelineRow, requested: string | undefined, defaultStageId: string | null | undefined): { stage?: PipelineStage; error?: FieldError } {
  const stages = stagesOf(pipeline);
  if (!stages.length) return { error: { field: "stage", message: `Pipeline "${pipeline.name}" has no stages.` } };
  if (requested === undefined) {
    // Distressed Debt lists On Hold first; a new deal there starts in the first working stage.
    const first = isDistressedDebtPipeline(pipeline) ? stages.find((s) => s.id !== DISTRESSED_ON_HOLD_STAGE_ID) ?? stages[0] : stages[0];
    return { stage: stages.find((s) => s.id === defaultStageId) ?? first };
  }
  const want = requested.trim().toLowerCase();
  const hit = stages.find((s) => s.id === requested.trim()) ?? stages.find((s) => s.id.toLowerCase() === want) ?? stages.find((s) => s.label.trim().toLowerCase() === want);
  if (hit) return { stage: hit };
  const near = closestMatches(requested, stages.map((s) => s.label), 3);
  return { error: { field: "stage", value: requested, message: `Stage is not in pipeline "${pipeline.name}".`, closest: near.map((label) => stages.find((s) => s.label === label)).filter(Boolean) } };
}

async function loadMembers(sb: SupabaseClient, companyId: string): Promise<Member[]> {
  const { data, error } = await sb.from("company_members").select("user_id").eq("company_id", companyId);
  if (error) throw new Error(error.message);
  const ids = (data ?? []).map((r: { user_id: string }) => r.user_id);
  if (!ids.length) return [];
  const { data: profs, error: pErr } = await sb.from("profiles").select("user_id, email, full_name, display_name").in("user_id", ids);
  if (pErr) throw new Error(pErr.message);
  return ids.map((id) => {
    const p = (profs ?? []).find((x: { user_id: string }) => x.user_id === id) as { email?: string | null; full_name?: string | null; display_name?: string | null } | undefined;
    // Same label the Create Deal form stores for Deal Owner / Deal Manager.
    const label = p?.display_name || p?.email || id.slice(0, 8);
    const names = [p?.display_name, p?.full_name, p?.email].filter((v): v is string => !!v).map((v) => v.trim().toLowerCase());
    return { user_id: id, label, email: p?.email ?? null, names };
  });
}

const contactName = (c: { first_name?: string | null; last_name?: string | null; full_name?: string | null; email?: string | null }) =>
  [c.first_name, c.last_name].filter(Boolean).join(" ").trim() || c.full_name || c.email || "";

/** Validate the input and build everything the RPC needs, without writing. */
export async function prepareCreateDeal(sb: SupabaseClient, userId: string, input: CreateDealInput, companyId: string): Promise<{ prepared?: PreparedDeal; errors?: FieldError[]; optionErrors?: OptionFieldError[] }> {
  const errors: FieldError[] = [];
  const warnings: string[] = [];
  const row: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) if (v !== undefined && !CONTROL_KEYS.has(k)) row[k] = v;

  const settings: DealSettings | null = await loadDealSettings(sb, companyId);
  const { data: pipes, error: pErr } = await sb.from("deal_pipelines").select("id, name, is_default, position, stages").eq("company_id", companyId).order("position", { ascending: true });
  if (pErr) throw new Error(pErr.message);
  const { pipeline, error: pipeErr } = resolvePipeline((pipes ?? []) as PipelineRow[], input.pipeline_id);
  if (pipeErr) return { errors: [pipeErr] };
  const { stage, error: stageErr } = resolveStage(pipeline!, input.stage, settings?.default_deal_stage_id);
  if (stageErr) errors.push(stageErr);
  row.pipeline_id = pipeline!.id;
  if (stage) row.stage = stage.id;

  // Distressed Debt pipeline uses deal_class 'distressed' (as its own create form does).
  const isDistressed = pipeline!.name === "Distressed Debt";
  if (row.deal_class === undefined) row.deal_class = isDistressed ? "distressed" : "standard";
  if (isDistressed !== (row.deal_class === "distressed")) {
    errors.push({ field: "deal_class", value: row.deal_class, message: "deal_class 'distressed' is required in, and only allowed in, the Distressed Debt pipeline." });
  }
  errors.push(...distressedFieldErrors(row, isDistressed));
  // Our Fee starts at the Distressed Debt default, as in that pipeline's create form.
  if (isDistressed && row.success_fee_percent === undefined) {
    row.success_fee_percent = DISTRESSED_DEFAULT_FEE_PERCENT;
    warnings.push(`success_fee_percent defaulted to ${DISTRESSED_DEFAULT_FEE_PERCENT}% (Our Fee default for Distressed Debt deals).`);
  }

  // Option-backed fields
  const optionErrors: OptionFieldError[] = [];
  for (const field of Object.keys(DEAL_OPTION_FIELDS) as DealOptionField[]) {
    if (!(field in row) || row[field] === null) continue;
    const res = validateDealOption(field, row[field], dealOptionList(field, settings), !!input.allow_new_options, closestMatches);
    if (res.error) optionErrors.push(res.error);
    else {
      row[field] = res.value;
      if (res.added) warnings.push(`${field}: saved value(s) not in the app's list because allow_new_options is true: ${res.added.join(", ")}. The workspace option list itself was not changed.`);
    }
  }
  // Sale Type (Distressed Debt) is stored as a list in its own column.
  saleTypeToStorage(row);
  if (typeof row.dd_intermediary_contact_id === "string") {
    const { data: agent, error: agentErr } = await sb.from("contacts").select("id").eq("id", row.dd_intermediary_contact_id).eq("org_company_id", companyId).maybeSingle();
    if (agentErr) throw new Error(agentErr.message);
    if (!agent) errors.push({ field: "dd_intermediary_contact_id", value: row.dd_intermediary_contact_id, message: "Contact not found in your workspace (see search_contacts)." });
  }
  if (Array.isArray(row.why_not_moving_forward) && row.why_not_moving_forward.length > NAITIVE_MAX_WHY_NOT) {
    errors.push({ field: "why_not_moving_forward", value: row.why_not_moving_forward, message: `Pick up to ${NAITIVE_MAX_WHY_NOT} reasons (same limit as the form).` });
  }
  const dealTypes = Array.isArray(row.deal_type) ? (row.deal_type as string[]) : [];
  if ("deal_type" in row) row.deal_type = dealTypes.length > 0 ? JSON.stringify(dealTypes) : null;
  if (row.engagement_type === undefined) row.engagement_type = dealOptionList("engagement_type", settings).values[0] || "advisory";
  if (row.value === undefined) row.value = 0;

  // People: store the same member label the form stores; resolve deal_owner_user_id.
  const needsMembers = ["deal_owner", "manager", "analyst", "deal_owner_user_id"].some((k) => typeof row[k] === "string");
  if (needsMembers) {
    const members = await loadMembers(sb, companyId);
    const match = (v: string) => members.filter((m) => m.names.includes(v.trim().toLowerCase()));
    for (const k of ["deal_owner", "manager", "analyst"]) {
      if (typeof row[k] !== "string") continue;
      const hits = match(row[k] as string);
      if (hits.length === 1) row[k] = hits[0].label;
      else if (hits.length > 1) warnings.push(`${k} "${row[k]}" matches several workspace users; stored as text. Use list_workspace_users to disambiguate.`);
      else warnings.push(`${k} "${row[k]}" is not a workspace user; stored as text.`);
    }
    if (typeof row.deal_owner_user_id === "string") {
      const owner = members.find((m) => m.user_id === row.deal_owner_user_id);
      if (!owner) errors.push({ field: "deal_owner_user_id", value: row.deal_owner_user_id, message: "Not a member of your workspace (see list_workspace_users)." });
      else if (row.deal_owner === undefined) row.deal_owner = owner.label;
    } else if (typeof row.deal_owner === "string") {
      const hits = members.filter((m) => m.label === row.deal_owner);
      if (hits.length === 1) row.deal_owner_user_id = hits[0].user_id;
    }
  }

  // Referral: verify the contact and fill referred_by from its name.
  if (typeof row.referred_by_contact_id === "string") {
    const { data: c, error } = await sb.from("contacts").select("id, first_name, last_name, full_name, email").eq("id", row.referred_by_contact_id).eq("org_company_id", companyId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!c) errors.push({ field: "referred_by_contact_id", value: row.referred_by_contact_id, message: "Contact not found in your workspace." });
    else if (row.referred_by === undefined) row.referred_by = contactName(c);
  }
  if (typeof row.referred_by_crm_company_id === "string") {
    const { data: company, error } = await sb.from("crm_companies").select("id")
      .eq("id", row.referred_by_crm_company_id).eq("org_company_id", companyId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!company) errors.push({ field: "referred_by_crm_company_id", value: row.referred_by_crm_company_id, message: "Company not found in your workspace." });
  }
  // Form: a prefilled referral source defaults Sourced Via to "Referral".
  if (row.sourced_via === undefined && (row.referred_by || row.referred_by_contact_id)) {
    const options = dealOptionList("sourced_via", settings).values;
    const referral = options.find((o) => o.toLowerCase() === "referral");
    if (referral) { row.sourced_via = referral; warnings.push('sourced_via defaulted to "Referral" because a referral source was given (same as the form).'); }
  }

  // Channel partner: must be in the caller's workspace; defaults Sourced Via like the form's partner picker.
  if (typeof row.channel_partner_id === "string") {
    const { data: cp, error } = await sb.from("channel_partners").select("id").eq("id", row.channel_partner_id).eq("company_id", companyId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!cp) errors.push({ field: "channel_partner_id", value: row.channel_partner_id, message: "Channel partner not found in your workspace (see list_channel_partners)." });
    else if (row.sourced_via === undefined) {
      const option = dealOptionList("sourced_via", settings).values.find((o) => o.toLowerCase() === "channel partner");
      if (option) { row.sourced_via = option; warnings.push('sourced_via defaulted to "Channel Partner" because channel_partner_id was given.'); }
    }
  }

  // Current lender name
  if (typeof row.current_lender_id === "string" && row.current_lender_name === undefined) {
    const { data: l } = await sb.from("master_lenders").select("name").eq("id", row.current_lender_id).maybeSingle();
    if (!l) errors.push({ field: "current_lender_id", value: row.current_lender_id, message: "Funding source not found or not visible to you." });
    else row.current_lender_name = (l as { name: string }).name;
  }

  // Client contacts: resolve to ids (never create); mirror the first into contact / contact_info like the form.
  const contacts: Array<{ contact_id: string; role?: string }> = [];
  for (const [i, cc] of (input.client_contacts ?? []).entries()) {
    if (Boolean(cc.contact_id) === Boolean(cc.email)) { errors.push({ field: `client_contacts[${i}]`, value: cc, message: "Provide contact_id or email, not both." }); continue; }
    let q = sb.from("contacts").select("id, first_name, last_name, full_name, email").eq("org_company_id", companyId);
    q = cc.contact_id ? q.eq("id", cc.contact_id) : q.ilike("email", String(cc.email).trim());
    const { data, error } = await q.limit(2);
    if (error) throw new Error(error.message);
    const found = (data ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null; full_name: string | null; email: string | null }>;
    if (found.length === 0) { errors.push({ field: `client_contacts[${i}]`, value: cc, message: "Contact not found in your workspace; create_deal never creates contacts (use create_contact first)." }); continue; }
    if (found.length > 1) { errors.push({ field: `client_contacts[${i}]`, value: cc, message: "Several contacts share this email; pass contact_id." }); continue; }
    if (!contacts.some((x) => x.contact_id === found[0].id)) contacts.push({ contact_id: found[0].id, ...(cc.role !== undefined ? { role: cc.role } : {}) });
    if (contacts.length === 1 && i === (input.client_contacts ?? []).findIndex(() => true) && row.contact === undefined && row.contact_info === undefined) {
      row.contact = contactName(found[0]);
      if (found[0].email) row.contact_info = found[0].email;
    }
  }

  // Status Note: same HTML formatting update_deal uses.
  if (typeof row.notes === "string") row.notes = toHtml(row.notes);

  // Fields the form requires but the tool does not.
  if (!row.value) warnings.push("value is 0; the Create Deal form requires an amount.");
  // Distressed Debt deals have no Deal Type: their Needs List + Q&A items are always used.
  if (!dealTypes.length && !isDistressed) warnings.push("No deal_type; the form requires at least one Deal Type (it also selects the Outstanding Items checklist).");
  if (dealTypes.length && isDistressed) warnings.push("deal_type is saved but not used for Distressed Debt deals: they always start with the Distressed Debt Needs List + Q&A items and no deal-type checklists.");
  if (!contacts.length && !row.contact) warnings.push("No client contact; the form requires at least one.");
  if (!row.notes) warnings.push("No Status Note (notes); the form requires one.");
  if (!row.sourced_via) warnings.push("No sourced_via; the form requires a source.");
  if (companyId === FIFTH_LINE_COMPANY_ID && (!row.deal_owner || !row.manager)) warnings.push("Blank Deal Owner / Deal Manager default to James Turner for 5th Line deals (database rule).");

  if (errors.length || optionErrors.length) return { errors, optionErrors };

  // Distressed Debt deals start with no milestones (none are defined for that pipeline yet).
  const defaults = isDistressed ? [] : await loadDefaultMilestones(sb, companyId);
  const milestones = buildDefaultMilestoneRows(defaults, "pending", userId, new Date()).map((m) => ({ title: m.title, due_date: m.due_date, position: m.position }));

  return {
    prepared: {
      companyId,
      pipeline: { id: pipeline!.id, name: pipeline!.name },
      stage: stage!,
      row,
      dealTypes: isDistressed ? [] : dealTypes,
      milestones,
      contacts,
      aliases: input.aliases ?? [],
      warnings,
    },
  };
}

export interface EffectResult { effect: string; status: "ok" | "skipped" | "failed"; detail?: unknown }

async function step(results: EffectResult[], effect: string, fn: () => Promise<{ status?: EffectResult["status"]; detail?: unknown } | void>) {
  try {
    const r = (await fn()) || {};
    results.push({ effect, status: r.status ?? "ok", ...(r.detail !== undefined ? { detail: r.detail } : {}) });
  } catch (e) {
    results.push({ effect, status: "failed", detail: e instanceof Error ? e.message : String(e) });
  }
}

const invokeOutcome = async (p: Promise<{ error: unknown; data?: unknown }>) => {
  const { error, data } = await p;
  if (error) throw new Error(error instanceof Error ? error.message : String(error));
  return { detail: data };
};

/**
 * The non-transactional steps the Create Deal form runs after the insert, in
 * the same order (useDealsDatabase.createDeal, then CreateDealDialog), using
 * the same shared functions. Awaited so each outcome can be reported.
 */
export async function runPostCreateEffects(sb: SupabaseClient, userId: string, companyId: string, deal: Record<string, unknown>, dealTypes: string[]): Promise<EffectResult[]> {
  const results: EffectResult[] = [];
  const dealId = String(deal.id);
  await step(results, "user_activity_log (feature_used: deal_created)", async () => {
    const { error } = await insertUserActivity(sb, userId, { event_type: "feature_used", event_data: { feature: "deal_created", deal_id: dealId, company: deal.company, source: "mcp create_deal" }, company_id: companyId });
    if (error) throw new Error((error as { message?: string }).message ?? String(error));
  });
  await Promise.all([
    step(results, "workflows (new_deal)", async () => {
      const runs = await dispatchWorkflows(sb, "new_deal", { dealId, dealName: deal.company });
      if (!runs.length) return { status: "skipped", detail: "No active new_deal workflows." };
      const settled = await Promise.all(runs.map(async (r) => ({ workflow: r.name, error: (await r.result).error ? String((await r.result).error) : null })));
      return { status: settled.some((s) => s.error) ? "failed" : "ok", detail: settled };
    }),
    step(results, "HubSpot deal sync (hubspot-create-deal)", () => invokeOutcome(invokeHubSpotCreateDeal(sb, dealId))),
  ]);
  await step(results, "Outstanding Items (Active Pipeline deal-type rounds)", async () => {
    if (!dealTypes.length) return { status: "skipped", detail: "No deal types." };
    if (!(await isActivePipelineWith(sb, (deal.pipeline_id as string | null) ?? null, companyId))) return { status: "skipped", detail: "Not the Active (default) pipeline." };
    const initial = await autoPopulateOutstandingItemsWith(sb, dealId, dealTypes, companyId, userId, "initial items");
    const kickoff = isFinalCreditItemsStage(deal.stage as string) ? await autoPopulateOutstandingItemsWith(sb, dealId, dealTypes, companyId, userId, "kick off") : null;
    return { detail: { initial_items: initial.inserted, kick_off: kickoff?.inserted ?? null } };
  });
  await step(results, "Demo tenant funding-source seed", async () => {
    if (companyId !== DEMO_COMPANY_ID) return { status: "skipped", detail: "Runs only in the Demo Access workspace." };
    await seedDemoDealFundingSourcesWith(sb, dealId, userId, companyId);
  });
  await step(results, "Data-room checklist (deal-type defaults)", async () => {
    let count = 0;
    for (const dt of dealTypes) {
      count = await populateDefaultChecklistWith(sb, dealId, dt, companyId, userId);
      if (count > 0) break;
    }
    return dealTypes.length ? { detail: { items: count } } : { status: "skipped", detail: "No deal types." };
  });
  await step(results, "Outstanding Items (deal-type or Standard Checklist; Distressed Debt deals get only their Needs List + Q&A)", async () => {
    const r = await applyDefaultChecklistToOutstandingItemsWith(sb, dealId, dealTypes, companyId, userId);
    return { detail: r };
  });
  results.push({
    effect: "outgoing webhooks (webhook-sync INSERT)",
    status: "ok",
    detail: "Sent once by the deals INSERT database trigger when the deal was saved; not called again here so configured webhooks receive a single event.",
  });
  return results;
}

/** Database-trigger side effects that run inside the create transaction (same as a form-created deal). */
export const DATABASE_SIDE_EFFECTS = [
  "Initial stage-history row and stage-entered timestamps",
  "New-deal stage workflow trigger (wf-stage-trigger)",
  "Deal-created notification emails per each user's notification preferences (on_deal_change_notify_email)",
  "Deal follow-up dispatch (notification-engine), agent triggers and milestone automation",
  "Active Pipeline batched update email queue when the deal is in the Active pipeline",
  "Outgoing webhooks (webhook_sync_deals_insert)",
  "5th Line only: blank Deal Owner/Manager default to James Turner and the Q&A Notes note is seeded",
];
