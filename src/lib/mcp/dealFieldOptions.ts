/**
 * Option lists for deal columns, mirroring the Create Deal form and Deal
 * Information dropdowns. Shared by list_field_options and create_deal.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { EXCLUSIVITY_CONFIG, STATUS_CONFIG } from "../../types/deal";
import {
  DEFAULT_DEAL_TYPES, parseDealTypesFromJson, resolveBusinessModelOptions, resolveEngagementOptions, resolveSourcedViaOptions,
} from "../deals/dealOptions";
import {
  DISTRESSED_DB_COLUMNS, DISTRESSED_DEFAULT_STATUSES, DISTRESSED_SALE_TYPES, normalizeSaleTypes, FINSERV_CLIENT_TYPES, FINSERV_FEE_TYPES, FINSERV_LEAD_SOURCES, FINSERV_OPPORTUNITY_TYPES, FINSERV_SERVICES,
} from "../../config/pipelineFieldSchemas";
import {
  NAITIVE_DM_PRESENT_OPTIONS, NAITIVE_ICP_OPTIONS, NAITIVE_OUTCOME_OPTIONS, NAITIVE_OWNED_BY_OPTIONS,
  NAITIVE_PROSPECT_TYPE_OPTIONS, NAITIVE_SOURCE_OPTIONS, NAITIVE_WHY_NOT_OPTIONS,
} from "../../config/naitivePipelineOptions";

export const DEAL_CLASSES = ["standard", "naitive", "finserv", "distressed"] as const;

/**
 * array: column holds several values. coded: stored as an id, a label is also
 * accepted. workspace: the list is configurable, so allow_new_options may bypass it.
 */
export const DEAL_OPTION_FIELDS = {
  deal_type: { array: true, coded: true, workspace: true },
  engagement_type: { array: false, coded: true, workspace: true },
  sourced_via: { array: false, coded: false, workspace: true },
  business_model: { array: false, coded: false, workspace: true },
  exclusivity: { array: false, coded: true, workspace: false },
  status: { array: false, coded: true, workspace: false },
  deal_class: { array: false, coded: false, workspace: false },
  client_type: { array: false, coded: false, workspace: true },
  opportunity_type: { array: false, coded: false, workspace: true },
  fee_type: { array: false, coded: false, workspace: true },
  services_offered: { array: true, coded: false, workspace: true },
  lead_source: { array: false, coded: false, workspace: true },
  icp_category: { array: false, coded: false, workspace: true },
  prospect_type: { array: false, coded: false, workspace: true },
  owned_by: { array: false, coded: false, workspace: true },
  dm_present: { array: false, coded: false, workspace: true },
  outcome: { array: false, coded: false, workspace: true },
  why_not_moving_forward: { array: true, coded: false, workspace: true },
  dd_sale_type: { array: true, coded: false, workspace: false },
  dd_default_status: { array: false, coded: false, workspace: false },
} as const;
export type DealOptionField = keyof typeof DEAL_OPTION_FIELDS;

export interface DealSettings {
  deal_types?: unknown;
  deal_sourced_via_options?: unknown;
  deal_info_layout?: unknown;
  industry_options?: unknown;
  default_deal_stage_id?: string | null;
}

export interface DealOptionList { values: string[]; labels?: Record<string, string>; source: string }

export async function loadDealSettings(sb: SupabaseClient, companyId: string | null | undefined): Promise<DealSettings | null> {
  if (!companyId) return null;
  const { data, error } = await sb
    .from("company_settings")
    .select("deal_types, deal_sourced_via_options, deal_info_layout, industry_options, default_deal_stage_id")
    .eq("company_id", companyId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as DealSettings | null) ?? null;
}

const coded = (entries: Array<{ id: string; label: string }>) => ({
  values: entries.map((e) => e.id),
  labels: Object.fromEntries(entries.map((e) => [e.id, e.label])),
});

export function dealOptionList(field: DealOptionField, settings: DealSettings | null): DealOptionList {
  switch (field) {
    case "deal_type":
      return { ...coded(parseDealTypesFromJson(settings?.deal_types) ?? DEFAULT_DEAL_TYPES), source: "Workspace Deal Types (Settings → Deal Types); values are stored as ids, labels are accepted." };
    case "engagement_type":
      return { ...coded(resolveEngagementOptions(settings?.deal_info_layout)), source: "Workspace Engagement options; stored as ids, labels are accepted." };
    case "sourced_via":
      return { values: resolveSourcedViaOptions(settings?.deal_sourced_via_options), source: "Workspace Sourced Via options." };
    case "business_model":
      return { values: resolveBusinessModelOptions(settings?.industry_options), source: "Workspace Business Model list (shared with funding-source Industries)." };
    case "exclusivity":
      return { ...coded(Object.entries(EXCLUSIVITY_CONFIG).map(([id, c]) => ({ id, label: c.label }))), source: "Exclusivity dropdown; null = not set." };
    case "status":
      return { ...coded(Object.entries(STATUS_CONFIG).map(([id, c]) => ({ id, label: c.label }))), source: "Deal status dropdown; null = No status (the Create Deal form's default)." };
    case "deal_class":
      return { values: [...DEAL_CLASSES], source: "Deal class; 'distressed' only in the Distressed Debt pipeline (and required there)." };
    case "client_type": return { values: [...FINSERV_CLIENT_TYPES], source: "FinServ Client Type dropdown." };
    case "opportunity_type": return { values: [...FINSERV_OPPORTUNITY_TYPES], source: "FinServ Opportunity Type dropdown." };
    case "fee_type": return { values: [...FINSERV_FEE_TYPES], source: "FinServ Fee Type dropdown." };
    case "services_offered": return { values: [...FINSERV_SERVICES], source: "FinServ Services Offered multi-select." };
    case "lead_source": {
      const seen = new Set<string>();
      const values = [...FINSERV_LEAD_SOURCES, ...NAITIVE_SOURCE_OPTIONS].filter((v) => !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
      return { values, source: "Lead Source options from the FinServ and naitive Pipeline forms." };
    }
    case "icp_category": return { values: [...NAITIVE_ICP_OPTIONS], source: "naitive Pipeline ICP Category dropdown." };
    case "prospect_type": return { values: [...NAITIVE_PROSPECT_TYPE_OPTIONS], source: "naitive Pipeline Prospect Type dropdown." };
    case "owned_by": return { values: [...NAITIVE_OWNED_BY_OPTIONS], source: "naitive Pipeline Owned By dropdown." };
    case "dm_present": return { values: [...NAITIVE_DM_PRESENT_OPTIONS], source: "naitive Pipeline DM Present dropdown." };
    case "outcome": return { values: [...NAITIVE_OUTCOME_OPTIONS], source: "naitive Pipeline Outcome dropdown." };
    case "why_not_moving_forward": return { values: [...NAITIVE_WHY_NOT_OPTIONS], source: "naitive Pipeline Why Not Moving Forward (up to 3)." };
    case "dd_sale_type": return { values: [...DISTRESSED_SALE_TYPES], source: "Distressed Debt pipeline Sale Type (multi-select: pass an array; a single string is also accepted)." };
    case "dd_default_status": return { values: [...DISTRESSED_DEFAULT_STATUSES], source: "Distressed Debt pipeline Default Status dropdown." };
  }
}

export interface OptionFieldError { field: string; invalid: string[]; suggestions: Record<string, string[]> }

/**
 * Validate one option-backed deal field. Matching is case-insensitive; coded
 * fields accept the id or the label and return the id.
 */
export function validateDealOption(
  field: DealOptionField, value: unknown, list: DealOptionList, allowNew: boolean,
  closest: (v: string, options: readonly string[]) => string[],
): { value: unknown; error?: OptionFieldError; added?: string[] } {
  if (value === null || value === undefined) return { value };
  const spec = DEAL_OPTION_FIELDS[field];
  const byKey = new Map<string, string>();
  for (const v of list.values) byKey.set(v.toLowerCase(), v);
  if (list.labels) for (const [id, label] of Object.entries(list.labels)) if (!byKey.has(label.toLowerCase())) byKey.set(label.toLowerCase(), id);
  const parts = spec.array ? (Array.isArray(value) ? (value as string[]) : [String(value)]) : [String(value)];
  const out: string[] = [];
  const invalid: string[] = [];
  for (const raw of parts) {
    const t = String(raw ?? "").trim();
    if (!t) continue;
    const hit = byKey.get(t.toLowerCase());
    if (hit) { if (!out.includes(hit)) out.push(hit); } else invalid.push(t);
  }
  if (invalid.length && !(allowNew && spec.workspace)) {
    const display = list.labels ? list.values.map((v) => `${v} (${list.labels![v]})`) : list.values;
    return {
      value,
      error: {
        field,
        invalid,
        suggestions: Object.fromEntries(invalid.map((v) => {
          const near = closest(v, [...list.values, ...Object.values(list.labels ?? {})]);
          const ids = near.map((n) => byKey.get(n.toLowerCase()) ?? n);
          return [v, [...new Set(ids)].map((id) => display[list.values.indexOf(id)] ?? id).slice(0, 3)];
        })),
      },
    };
  }
  const added = invalid;
  const all = [...out, ...added];
  return { value: spec.array ? all : all[0] ?? null, added: added.length ? added : undefined };
}

/** Connector name of the Sale Type list; it is stored in `deals.dd_sale_types`. */
export const SALE_TYPE_API_FIELD = "dd_sale_type";
export const SALE_TYPE_DB_COLUMN = "dd_sale_types";

/** Distressed Debt-only deal columns present in a create/update payload (connector or storage names). */
export function distressedFieldsIn(row: Record<string, unknown>): string[] {
  return [...new Set([...DISTRESSED_DB_COLUMNS, SALE_TYPE_API_FIELD])].filter((c) => row[c] !== undefined);
}

/** Moves a validated `dd_sale_type` (array, single string or null) to its storage column; an empty list clears it. */
export function saleTypeToStorage(row: Record<string, unknown>): void {
  if (row[SALE_TYPE_API_FIELD] === undefined) return;
  row[SALE_TYPE_DB_COLUMN] = normalizeSaleTypes(row[SALE_TYPE_API_FIELD]);
  delete row[SALE_TYPE_API_FIELD];
}

/**
 * Connector view of a deal row: `dd_sale_type` is always the Sale Type list and the storage
 * column name is hidden. Distressed Debt rows that carry `total_fee` also say when the
 * expected fee is not known yet (no Expected Price or Lender Credit Bid).
 */
export function presentDealRow<T extends Record<string, unknown>>(row: T): T {
  if (!row || typeof row !== "object") return row;
  let out: Record<string, unknown> = row;
  if (SALE_TYPE_DB_COLUMN in row || SALE_TYPE_API_FIELD in row) {
    const { [SALE_TYPE_DB_COLUMN]: list, ...rest } = row as Record<string, unknown>;
    out = { ...rest, [SALE_TYPE_API_FIELD]: normalizeSaleTypes(list ?? rest[SALE_TYPE_API_FIELD]) };
  }
  if (out.deal_class === "distressed" && "total_fee" in out) {
    out = { ...out, expected_fee: out.total_fee ?? null, expected_fee_tbd: out.total_fee === null || out.total_fee === undefined };
  }
  return out as T;
}

/** One error per Distressed Debt field passed for a deal outside that pipeline. */
export function distressedFieldErrors(row: Record<string, unknown>, isDistressed: boolean): Array<{ field: string; value: unknown; message: string }> {
  if (isDistressed) return [];
  return distressedFieldsIn(row).map((field) => ({ field, value: row[field], message: "Only available for deals in the Distressed Debt pipeline." }));
}
