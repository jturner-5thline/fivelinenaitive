/**
 * Lender Intelligence dashboard → Active Lenders and New Qualified Lenders.
 * Shared by LenderAnalyticsDialog, useNewQualifiedLenders and the read-only MCP
 * dashboard tool so connector values always equal the tiles. Import-safe: no
 * React, no browser globals, relative imports only. Never writes.
 */
import type { AnySb } from "./debtStageEntry";

export function normalizeLabel(s: string | null | undefined): string {
  return (s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** A deal counts for its lenders from when it entered "Lenders in Review" ("Initial Lender Review" is not an alias). */
export function isSentToLendersStage(label: string | null | undefined): boolean {
  const n = normalizeLabel(label);
  if (!n) return false;
  return n === "lenders in review" || n.includes("lenders in review");
}

export function isTermsIssuedStage(label: string | null | undefined): boolean {
  const n = normalizeLabel(label);
  if (!n) return false;
  return n === "terms issued" || n.includes("terms issued");
}

/** Ordinal milestone reached (1..7) for a lender stage label, or 0 if not on the linear path. 7 = Draft Terms or later. */
export function stageOrdinal(label: string): number {
  const n = normalizeLabel(label);
  if (!n) return 0;
  if (
    n.includes("term") || n.includes("due diligence") || n.includes("diligence") || n.includes("agreement") ||
    n.includes("funded") || n.includes("invoiced") || n.includes("closed") || n === "won"
  ) return 7;
  if (n.includes("management call completed") || n.includes("mgmt call completed")) return 6;
  if (n.includes("management call") || n.includes("mgmt call")) return 5;
  if (n.includes("reviewing") || n === "in review" || n.includes("in review")) return 4;
  if (n.includes("sent drl") || n.includes("drl sent") || n.includes("submitted")) return 3;
  if (n.includes("inquiry")) return 2;
  if (n.includes("outreach") || n.includes("introduced") || n === "on deck") return 1;
  return 0;
}

export function isTerminal(label: string, passReason: string | null): { passed: boolean; unresponsive: boolean; onHold: boolean } {
  const n = normalizeLabel(label);
  const passed = !!passReason || n.includes("pass") || n.includes("declin") || n.includes("not a fit") || n === "lost";
  const unresponsive = n.includes("unresponsive") || n.includes("stale") || n.includes("no response");
  const onHold = n.includes("on hold");
  return { passed, unresponsive, onHold };
}

export interface StageConfigRow { company_id: string | null; stages: unknown }
export const GLOBAL_STAGE_KEY = "__global__";

/** stage id → label per company, plus a GLOBAL_STAGE_KEY fallback (company-less configs, then first label seen). */
export function buildStageLabelMaps(configs: StageConfigRow[]): Map<string, Map<string, string>> {
  const map = new Map<string, Map<string, string>>();
  const global = new Map<string, string>();
  for (const cfg of configs) {
    const stages = Array.isArray(cfg.stages) ? (cfg.stages as Array<{ id?: string; label?: string }>) : [];
    let m = cfg.company_id ? map.get(cfg.company_id) : global;
    if (cfg.company_id && !m) { m = new Map(); map.set(cfg.company_id, m); }
    const target = m ?? global;
    for (const s of stages) {
      if (s?.id && s?.label) {
        target.set(s.id, s.label);
        if (!global.has(s.id)) global.set(s.id, s.label);
      }
    }
  }
  map.set(GLOBAL_STAGE_KEY, global);
  return map;
}

/** Lender stage label: UUID stage ids resolve through the deal's company config (then global); other values pass through. */
export function resolveLenderStageLabel(maps: Map<string, Map<string, string>>, stageRaw: string | null, companyId: string | null): string {
  if (!stageRaw) return "";
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(stageRaw);
  if (isUuid) {
    const fromCompany = companyId ? maps.get(companyId)?.get(stageRaw) : undefined;
    if (fromCompany) return fromCompany;
    return maps.get(GLOBAL_STAGE_KEY)?.get(stageRaw) ?? stageRaw;
  }
  return stageRaw;
}

export interface StageHistoryRow {
  deal_id: string;
  to_stage: string | null;
  to_stage_label_raw: string | null;
  unresolved_stage_label: string | null;
  changed_at: string;
}

/**
 * deal_id → earliest ms timestamp the deal entered "Lenders in Review"; deals
 * that never logged it fall back to their earliest "Terms Issued" entry.
 */
export function computeDealSentAt(
  history: StageHistoryRow[],
  dealCompanyById: Map<string, string | null>,
  maps: Map<string, Map<string, string>>,
): Map<string, number> {
  const global = maps.get(GLOBAL_STAGE_KEY) ?? new Map<string, string>();
  const sent = new Map<string, number>();
  const termsIssuedAt = new Map<string, number>();
  for (const h of history) {
    const companyId = dealCompanyById.get(h.deal_id) ?? null;
    const resolved = (companyId ? maps.get(companyId)?.get(h.to_stage || "") : null) ?? global.get(h.to_stage || "") ?? h.to_stage;
    const labels = [h.to_stage_label_raw, h.unresolved_stage_label, resolved];
    const t = new Date(h.changed_at).getTime();
    if (!Number.isFinite(t)) continue;
    if (labels.some(isSentToLendersStage)) {
      const prev = sent.get(h.deal_id);
      if (prev == null || t < prev) sent.set(h.deal_id, t);
    }
    if (labels.some(isTermsIssuedStage)) {
      const prev = termsIssuedAt.get(h.deal_id);
      if (prev == null || t < prev) termsIssuedAt.set(h.deal_id, t);
    }
  }
  for (const [dealId, ts] of termsIssuedAt) if (!sent.has(dealId)) sent.set(dealId, ts);
  return sent;
}

export interface LenderIntelDealLender {
  deal_id: string;
  name: string | null;
  stage: string | null;
  excluded_at?: string | null;
}

/**
 * The dashboard's in-scope deal_lenders rows: deal visible and not a test deal
 * (`dealMap` already excludes them), lender not excluded from the deal, deal
 * sent to lenders in [startMs, endMs) when a range applies, optional lender
 * directory scope, and lender not currently On Deck.
 */
export function selectLenderIntelligenceRows<L extends LenderIntelDealLender, D extends { company_id: string | null }>(args: {
  dealLenders: L[];
  dealMap: Map<string, D>;
  dealSentAt: Map<string, number>;
  startMs: number | null;
  endMs: number | null;
  maps: Map<string, Map<string, string>>;
  lenderNameSet?: Set<string> | null;
}): Array<{ dl: L; deal: D; label: string }> {
  const { dealLenders, dealMap, dealSentAt, startMs, endMs, maps, lenderNameSet } = args;
  const applyRange = startMs != null || endMs != null;
  const out: Array<{ dl: L; deal: D; label: string }> = [];
  for (const dl of dealLenders) {
    const deal = dealMap.get(dl.deal_id);
    if (!deal) continue;
    if (dl.excluded_at) continue;
    if (applyRange) {
      const sentTs = dealSentAt.get(dl.deal_id);
      if (sentTs == null) continue;
      if (startMs != null && sentTs < startMs) continue;
      if (endMs != null && sentTs >= endMs) continue;
    }
    if (lenderNameSet && !lenderNameSet.has((dl.name || "").trim().toLowerCase())) continue;
    const label = resolveLenderStageLabel(maps, dl.stage, deal.company_id);
    if (normalizeLabel(label) === "on deck") continue;
    out.push({ dl, deal, label });
  }
  return out;
}

/** Active Lenders key: trimmed, case-insensitive funding-source name ("unknown" when blank). */
export const activeLenderKey = (name: string | null | undefined) => ((name || "").trim() || "Unknown").toLowerCase();

/** Distinct funding sources among the in-scope rows (the Active Lenders tile). */
export function countActiveLenders(rows: Array<{ dl: { name: string | null } }>): { count: number; names: string[] } {
  const names = new Map<string, string>();
  for (const r of rows) {
    const display = (r.dl.name || "").trim() || "Unknown";
    const key = display.toLowerCase();
    if (!names.has(key)) names.set(key, display);
  }
  return { count: names.size, names: Array.from(names.values()) };
}

export interface NewQualifiedLenderRow {
  lender_id: string;
  lender_name: string | null;
  relationship_owners: string | null;
  trigger_kind: string | null;
  trigger_at: string;
  deal_id: string | null;
  deal_company: string | null;
  deal_added_at: string | null;
  delta_seconds: number | null;
}

/**
 * New Qualified Lenders via the workspace-scoped `get_new_qualified_lenders`
 * RPC: a directory add or primary-contact change in [start, end), followed by
 * the lender being attached to a deal within 14 days (bulk-import batches —
 * one created_at shared by 3+ deals — are ignored). One row per lender.
 */
export async function loadNewQualifiedLenders(sb: AnySb, tenantId: string, startIso: string | null, endIso: string | null): Promise<NewQualifiedLenderRow[]> {
  const { data, error } = await sb.rpc("get_new_qualified_lenders", { p_tenant_id: tenantId, p_start: startIso, p_end: endIso });
  if (error) throw error;
  return (data ?? []) as NewQualifiedLenderRow[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;

/** Every row a query returns, page by page — a single request stops at the 1,000-row page limit. */
async function readAllPages(build: () => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<AnyRow[]> {
  const out: AnyRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as AnyRow[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

/**
 * Everything the Lender Intelligence dashboard reads: all visible deal
 * funding-source rows, deals, lender stage configs and stage_enter history,
 * paged so no rows are dropped. Timeframe filtering happens in memory against
 * each deal's "sent to lenders" timestamp (deal_lenders.created_at was
 * backfilled in bulk and cannot drive cohorts).
 */
export async function fetchLenderIntelligenceData(sb: AnySb) {
  const [dealLenders, deals, cfgRes, history] = await Promise.all([
    readAllPages(() => sb.from("deal_lenders")
      .select("id, deal_id, name, stage, substage, pass_reason, approved_at, excluded_at, created_at, updated_at")
      .order("id", { ascending: true })),
    readAllPages(() => sb.from("deals").select("id, company, company_id, deal_type, manager, created_at, value").order("id", { ascending: true })),
    sb.from("lender_stage_configs").select("company_id, stages").limit(500),
    readAllPages(() => sb.from("deal_stage_history").select("deal_id, to_stage, to_stage_label_raw, unresolved_stage_label, changed_at")
      .eq("event_type", "stage_enter").order("changed_at", { ascending: true }).order("id", { ascending: true })),
  ]);
  if (cfgRes.error) throw cfgRes.error;
  return { dealLenders, deals, stageConfigs: (cfgRes.data ?? []) as StageConfigRow[], history: history as StageHistoryRow[] };
}
