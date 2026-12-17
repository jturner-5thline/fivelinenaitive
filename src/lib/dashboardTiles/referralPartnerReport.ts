/**
 * Referrals & Partners report (Sales & BD dashboard tab and the
 * get_referral_partner_report connector tool). The numbers come from the
 * `referral_partner_report` database routine; this module only adds the
 * referral tier, the per-hour ratios, filtering, sorting and totals.
 * Import-safe: relative imports only, no I/O at module scope.
 */
import type { AnySupabase } from "./stageQueries";
import { loadReferralClassification } from "../mcp/referralClassification";

export type SourceType = "referral" | "channel_partner";
export type ReportMonths = 12 | 24;
export const REPORT_MONTHS: readonly ReportMonths[] = [12, 24];
export const SOURCE_TYPE_LABELS: Record<SourceType, string> = { referral: "Referral", channel_partner: "Channel partner" };
export const PARTNER_STAGE_LABELS: Record<string, string> = { prospect: "Prospect", nurturing: "Nurturing", trial: "Trial", engaged: "Engaged" };

export interface ReportSourceRaw {
  key: string;
  type: SourceType;
  name: string;
  partner_id: string | null;
  contact_id: string | null;
  crm_company_id: string | null;
  company_name: string | null;
  stage: string | null;
  deals_added: number;
  qualified: number;
  signed: number;
  invoiced_revenue: number;
  qualified_pipeline: number;
  open_qualified_deals: number;
  deals_all_time: number;
  bd_hours: number;
  meetings: number;
  last_touch_at: string | null;
}

export interface ReportSource extends ReportSourceRaw {
  /** Referral tier (Tier 1-3 / Nurturing) or channel partner stage; null when not in either pipeline. */
  tier_or_stage: string | null;
  /** null = no meetings in the window (shown as "no meetings"). */
  revenue_per_bd_hour: number | null;
  pipeline_per_bd_hour: number | null;
}

export interface FirmCell { deals_added: number; qualified: number; signed: number; invoiced_revenue: number }
export interface FirmYear { year: number; referral: FirmCell; channel_partner: FirmCell; combined: FirmCell }
interface FirmRowRaw extends FirmCell { year: number; type: SourceType }

export interface ReferralPartnerReportRaw {
  company_id: string;
  generated_at: string;
  window: { months: number; start: string; end: string };
  history_start: string;
  qualified_stages: string[];
  signed_stages: string[];
  firm_view: FirmRowRaw[] | null;
  sources: ReportSourceRaw[];
  coverage: Record<string, number>;
}

export interface ReferralPartnerReport {
  window: { months: number; start: string; end: string };
  generated_at: string;
  history_start: string;
  qualified_stages: string[];
  signed_stages: string[];
  firm_view: FirmYear[];
  sources: ReportSource[];
  coverage: Record<string, number>;
  /** False when the referral tier lookup failed; rows then carry no tier. */
  tiers_available: boolean;
}

export const METRIC_HELP = {
  deals_added: "Referral-credited deals first recorded in the period. The date is the deal's earliest stage entry (or its created date when earlier), never an import date alone.",
  qualified: "Deals that first reached Proposal Issued or a later stage on the Active pipeline in the period. The stage list comes from Partner Rules.",
  signed: "Deals that first reached Final Credit Items (engagement signed) or a later stage on the Active pipeline in the period.",
  invoiced_revenue: "Sum of QuickBooks invoice amounts (invoiced, not paid) whose link to one of the source's referral-credited deals was confirmed, by invoice date in the period.",
  qualified_pipeline: "Deal value of the source's deals that sit today in a qualified stage and are still open (not Funded / Invoiced, Closed Won or Closed Lost). Not limited to the period.",
  last_touch_at: "Most recent contact with the source: the partner's Last contact (notes, activity, emails, meetings, recordings) or, for a referrer, the latest of contact activity, last email or meeting, and recorded meetings.",
  bd_hours: "Total length of synced calendar meetings and Claap recordings in the period that included the referrer or anyone at the partner firm (matched by email or company domain). A meeting with several sources is split evenly; internal-only meetings are left out.",
  revenue_per_bd_hour: "Invoiced revenue divided by BD hours for the same period. Shown as \"no meetings\" when there are no BD hours.",
  pipeline_per_bd_hour: "Qualified pipeline $ divided by BD hours for the period. Shown as \"no meetings\" when there are no BD hours.",
  type: "Referral = a referrer contact from the Referral Sources pipeline. Channel partner = a partner firm. A deal counts when Counted as referral is Yes, or when it is Auto and Sourced Via is Referral or Channel Partner. Internal referrers are excluded.",
  tier_or_stage: "Referral tier (Tier 1-3 or Nurturing) from the Referral Sources pipeline, or the channel partner's pipeline stage.",
} as const;
export type MetricKey = keyof typeof METRIC_HELP;

export function perHour(amount: number, hours: number): number | null {
  return hours > 0 ? amount / hours : null;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

export function deriveSource(raw: ReportSourceRaw, tierByContact: Map<string, string>, tierByCompany: Map<string, string>): ReportSource {
  const row = {
    ...raw,
    deals_added: num(raw.deals_added), qualified: num(raw.qualified), signed: num(raw.signed),
    invoiced_revenue: num(raw.invoiced_revenue), qualified_pipeline: num(raw.qualified_pipeline),
    open_qualified_deals: num(raw.open_qualified_deals), deals_all_time: num(raw.deals_all_time),
    bd_hours: num(raw.bd_hours), meetings: num(raw.meetings),
  };
  const tier = row.type === "channel_partner"
    ? (row.stage ? PARTNER_STAGE_LABELS[row.stage] ?? row.stage : null)
    : (row.contact_id ? tierByContact.get(row.contact_id) : row.crm_company_id ? tierByCompany.get(row.crm_company_id) : undefined) ?? null;
  return {
    ...row,
    tier_or_stage: tier,
    revenue_per_bd_hour: perHour(row.invoiced_revenue, row.bd_hours),
    pipeline_per_bd_hour: perHour(row.qualified_pipeline, row.bd_hours),
  };
}

const emptyCell = (): FirmCell => ({ deals_added: 0, qualified: 0, signed: 0, invoiced_revenue: 0 });

/** One row per calendar year with referral, channel partner and combined columns. */
export function pivotFirmView(rows: FirmRowRaw[] | null | undefined): FirmYear[] {
  const byYear = new Map<number, FirmYear>();
  for (const r of rows ?? []) {
    const y = byYear.get(r.year) ?? { year: r.year, referral: emptyCell(), channel_partner: emptyCell(), combined: emptyCell() };
    const cell: FirmCell = { deals_added: num(r.deals_added), qualified: num(r.qualified), signed: num(r.signed), invoiced_revenue: num(r.invoiced_revenue) };
    y[r.type] = cell;
    byYear.set(r.year, y);
  }
  return [...byYear.values()].sort((a, b) => a.year - b.year).map((y) => ({
    ...y,
    combined: {
      deals_added: y.referral.deals_added + y.channel_partner.deals_added,
      qualified: y.referral.qualified + y.channel_partner.qualified,
      signed: y.referral.signed + y.channel_partner.signed,
      invoiced_revenue: y.referral.invoiced_revenue + y.channel_partner.invoiced_revenue,
    },
  }));
}

export const NO_TIER = "(none)";

export function filterSources(rows: ReportSource[], f: { type?: SourceType | "all" | null; tierOrStage?: string[] | null }): ReportSource[] {
  const tiers = f.tierOrStage?.length ? new Set(f.tierOrStage.map((t) => t.toLowerCase())) : null;
  return rows.filter((r) =>
    (!f.type || f.type === "all" || r.type === f.type) &&
    (!tiers || tiers.has((r.tier_or_stage ?? NO_TIER).toLowerCase())));
}

export type SortKey = "name" | "type" | "tier_or_stage" | "deals_added" | "qualified" | "signed" | "invoiced_revenue" | "qualified_pipeline" | "last_touch_at" | "bd_hours" | "revenue_per_bd_hour" | "pipeline_per_bd_hour";
export const SORT_KEYS: readonly SortKey[] = ["name", "type", "tier_or_stage", "deals_added", "qualified", "signed", "invoiced_revenue", "qualified_pipeline", "last_touch_at", "bd_hours", "revenue_per_bd_hour", "pipeline_per_bd_hour"];

/** Sorts a copy; empty values (no tier, no touch, "no meetings") always go last. */
export function sortSources(rows: ReportSource[], key: SortKey, dir: "asc" | "desc"): ReportSource[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = a[key]; const bv = b[key];
    const an = av === null || av === undefined || av === ""; const bn = bv === null || bv === undefined || bv === "";
    if (an || bn) return an === bn ? a.name.localeCompare(b.name) : an ? 1 : -1;
    const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
    return cmp !== 0 ? cmp * sign : a.name.localeCompare(b.name);
  });
}

export interface ReportTotals extends FirmCell {
  sources: number;
  qualified_pipeline: number;
  bd_hours: number;
  meetings: number;
  revenue_per_bd_hour: number | null;
  pipeline_per_bd_hour: number | null;
}

/** Totals over the given rows; the per-hour ratios are recomputed from the summed amounts and hours. */
export function totalsRow(rows: ReportSource[]): ReportTotals {
  const t = rows.reduce((s, r) => ({
    deals_added: s.deals_added + r.deals_added, qualified: s.qualified + r.qualified, signed: s.signed + r.signed,
    invoiced_revenue: s.invoiced_revenue + r.invoiced_revenue, qualified_pipeline: s.qualified_pipeline + r.qualified_pipeline,
    bd_hours: s.bd_hours + r.bd_hours, meetings: s.meetings + r.meetings,
  }), { deals_added: 0, qualified: 0, signed: 0, invoiced_revenue: 0, qualified_pipeline: 0, bd_hours: 0, meetings: 0 });
  const hours = Math.round(t.bd_hours * 100) / 100;
  return { ...t, bd_hours: hours, sources: rows.length, revenue_per_bd_hour: perHour(t.invoiced_revenue, hours), pipeline_per_bd_hour: perHour(t.qualified_pipeline, hours) };
}

export function shapeReport(raw: ReferralPartnerReportRaw, tierByContact: Map<string, string>, tierByCompany: Map<string, string>, tiersAvailable: boolean): ReferralPartnerReport {
  return {
    window: raw.window, generated_at: raw.generated_at, history_start: raw.history_start,
    qualified_stages: raw.qualified_stages ?? [], signed_stages: raw.signed_stages ?? [],
    firm_view: pivotFirmView(raw.firm_view),
    sources: (raw.sources ?? []).map((s) => deriveSource(s, tierByContact, tierByCompany)),
    coverage: raw.coverage ?? {},
    tiers_available: tiersAvailable,
  };
}

/** Reads the report for one workspace and trailing window (12 or 24 months), read-only. */
export async function fetchReferralPartnerReport(sb: AnySupabase, companyId: string, months: ReportMonths, userId: string | null | undefined): Promise<ReferralPartnerReport> {
  const [reportRes, tiers] = await Promise.all([
    sb.rpc("referral_partner_report", { p_company_id: companyId, p_months: months }),
    loadReferralClassification(sb, companyId, userId).then((c) => c.classified, () => null),
  ]);
  if (reportRes.error) throw new Error(reportRes.error.message);
  const tierByContact = new Map<string, string>();
  const tierByCompany = new Map<string, string>();
  for (const c of tiers ?? []) {
    if (c.contact_id) tierByContact.set(c.contact_id, c.stage);
    else if (c.crm_company_id) tierByCompany.set(c.crm_company_id, c.stage);
  }
  return shapeReport(reportRes.data as ReferralPartnerReportRaw, tierByContact, tierByCompany, tiers !== null);
}
