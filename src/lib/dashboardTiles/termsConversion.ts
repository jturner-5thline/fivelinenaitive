/**
 * Debt Advisory "Other Metrics" → Terms Conversion Rate and Avg. Term Sheets /
 * Deal. Shared by useTermsConversionRate and the read-only MCP dashboard tool
 * so connector values always equal the tiles. Import-safe: no React, no
 * browser globals, relative imports only. Never writes.
 */
import { isExcludedDealName } from "../../utils/excludedDeals";
import { DEBT_ACTIVE_PIPELINE_ID, expandStageLabels, rollingAnchor, rollingMonthsWindow, type AnySb } from "./debtStageEntry";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (ymd: string) => `${MONTHS[Number(ymd.slice(5, 7)) - 1]} ${ymd.slice(0, 4)}`;

/**
 * Both tiles are trailing-12-month: the twelve calendar months ending at the
 * selected period's end month, capped at the current month — the same rolling
 * window as the other Debt Advisory TTM tiles. No period = as of today.
 */
export function termsConversionTtmWindow(periodEnd?: string | null, now = new Date()) {
  const { startDate, endDate } = rollingMonthsWindow(rollingAnchor(periodEnd || "9999-12-31", now), 12);
  return { startDate, endDate, label: `TTM ${monthLabel(startDate)} – ${monthLabel(endDate)}` };
}

/** Deal stages whose entry (in the selected period) qualifies a deal. */
export const TERMS_QUALIFYING_STAGES = ["submitted-to-lenders", "lenders-in-review"];

const norm = (s?: string | null) => (s || "").toLowerCase().replace(/[_-]+/g, " ").trim();

/**
 * Stage labels that mean "Term Sheets or later" when we cannot resolve the
 * lender stage against a configured stage order (legacy free-text stages).
 */
const TERMS_OR_LATER_TOKENS = [
  "terms issued", "term sheet", "term sheets", "in diligence", "due diligence", "diligence",
  "approved", "closing", "closed & funded", "closed and funded", "funded", "closed won",
];

const NEVER_TERMS_LABELS = new Set(["passed", "not a fit", "unresponsive", "declined", "excluded"]);

/** Token-based fallback used when the stage isn't present in a stage config. */
export function isLenderTermsOrLater(stage?: string | null, trackingStatus?: string | null): boolean {
  const s = norm(stage);
  const ts = norm(trackingStatus);
  if (!s) return false;
  if (ts === "passed" || NEVER_TERMS_LABELS.has(s)) return false;
  return TERMS_OR_LATER_TOKENS.some((t) => s.includes(t));
}

interface StageMeta {
  label: string;
  group: string;
  /** Position within the config's active-stage ladder, -1 when not active. */
  activeIndex: number;
  /** Position of the "Term Sheets" stage in that same ladder, -1 when absent. */
  termsIndex: number;
}

type StageLookup = Map<string, Map<string, StageMeta>>; // company_id ('' = global) -> stageId -> meta

function buildStageLookup(configs: Array<{ company_id: string | null; stages: unknown }>): StageLookup {
  const lookup: StageLookup = new Map();
  for (const cfg of configs) {
    const stages = Array.isArray(cfg.stages) ? (cfg.stages as Array<{ id?: string; label?: string; group?: string }>) : [];
    const active = stages.filter((s) => (s?.group ?? "active") === "active");
    const termsIndex = active.findIndex((s) => {
      const l = norm(s?.label);
      return l.includes("term sheet") || l.includes("terms issued");
    });
    const key = cfg.company_id ?? "";
    const target = lookup.get(key) ?? new Map<string, StageMeta>();
    lookup.set(key, target);
    for (const s of stages) {
      if (!s?.id) continue;
      target.set(s.id, { label: s.label ?? s.id, group: s.group ?? "active", activeIndex: active.findIndex((a) => a.id === s.id), termsIndex });
    }
  }
  return lookup;
}

function resolveStage(lookup: StageLookup, companyId: string | null, stageId: string | null): StageMeta | null {
  if (!stageId) return null;
  // Only trust the deal's own workspace config (or the global one). Scanning
  // every tenant's config causes cross-tenant id collisions.
  const scoped = companyId ? lookup.get(companyId)?.get(stageId) : undefined;
  return scoped ?? lookup.get("")?.get(stageId) ?? null;
}

export interface TermsConversionDealRow {
  deal_id: string;
  company: string;
  value: number;
  manager: string | null;
  current_stage: string;
  entered_at: string;
  pipeline_id: string;
}

export interface TermsConversionPerDeal {
  deal_id: string;
  company: string;
  numerator: number;
  denominator: number;
  /** Null means the deal has no in-scope funding sources. */
  rate: number | null;
}

export interface TermsConversionData {
  dealRates: TermsConversionPerDeal[];
  numerator: number;
  denominator: number;
  dealCount: number;
  numeratorDeals: TermsConversionDealRow[];
  denominatorDeals: TermsConversionDealRow[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

async function selectAll(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, paginate: boolean): Promise<Row[]> {
  if (!paginate) {
    const { data, error } = await build(0, 999); // range ignored when not paginating
    if (error) throw error;
    return (data ?? []) as Row[];
  }
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    const page = (data ?? []) as Row[];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

const chunk = <T,>(xs: T[], n: number) => { const out: T[][] = []; for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n)); return out; };

/**
 * Cohort = every Active Pipeline deal that entered "Submitted to Lenders" or
 * "Lenders in Review" between startIso and endIso (callers pass the
 * termsConversionTtmWindow bounds). Rate = the unweighted mean
 * of each deal's terms-or-later funding sources ÷ in-scope funding sources.
 * Zero-denominator deals are excluded; zero-term-sheet deals count as 0%. `paginate` reads past the
 * 1,000-row page limit (MCP long ranges); with fewer rows results are identical.
 */
export async function loadTermsConversion(sb: AnySb, startIso: string, endIso: string | null, paginate = false): Promise<TermsConversionData> {
  const empty: TermsConversionData = { numerator: 0, denominator: 0, dealCount: 0, dealRates: [], numeratorDeals: [], denominatorDeals: [] };

  const histRows = await selectAll((from, to) => {
    let q = sb.from("deal_stage_history").select("deal_id, changed_at")
      .eq("event_type", "stage_enter")
      .eq("pipeline_id", DEBT_ACTIVE_PIPELINE_ID)
      .in("to_stage", expandStageLabels(TERMS_QUALIFYING_STAGES))
      .gte("changed_at", startIso);
    if (endIso) q = q.lte("changed_at", endIso);
    return paginate ? q.order("changed_at", { ascending: true }).order("deal_id", { ascending: true }).range(from, to) : q;
  }, paginate);

  const enteredAt = new Map<string, string>();
  for (const r of histRows) {
    if (!r.deal_id) continue;
    const prev = enteredAt.get(r.deal_id);
    if (!prev || (r.changed_at && r.changed_at < prev)) enteredAt.set(r.deal_id, r.changed_at);
  }
  const dealIds = Array.from(enteredAt.keys());
  if (dealIds.length === 0) return empty;

  const idChunks = paginate ? chunk(dealIds, 200) : [dealIds];
  const [dealLists, cfgRes] = await Promise.all([
    Promise.all(idChunks.map(async (ids) => {
      const { data, error } = await sb.from("deals").select("id, company, company_id, value, manager, pipeline_id").in("id", ids);
      if (error) throw error;
      return (data ?? []) as Row[];
    })),
    sb.from("lender_stage_configs").select("company_id, stages").limit(500),
  ]);
  if (cfgRes.error) throw cfgRes.error;

  const kept = dealLists.flat().filter((d) => !isExcludedDealName(d.company));
  const keptIds = kept.map((d) => d.id as string);
  if (keptIds.length === 0) return empty;
  const dealById = new Map(kept.map((d) => [d.id as string, d]));
  const lookup = buildStageLookup((cfgRes.data ?? []) as Array<{ company_id: string | null; stages: unknown }>);

  const keptChunks = paginate ? chunk(keptIds, 200) : [keptIds];
  const rows = (await Promise.all(keptChunks.map((ids) => selectAll((from, to) => {
    const q = sb.from("deal_lenders").select("id, deal_id, name, stage, tracking_status").in("deal_id", ids);
    return paginate ? q.order("id", { ascending: true }).range(from, to) : q;
  }, paginate)))).flat();

  const classify = (r: Row) => {
    const deal: Row = dealById.get(r.deal_id) ?? {};
    const meta = resolveStage(lookup, deal.company_id ?? null, r.stage ?? null);
    const label = meta?.label ?? r.stage ?? "—";
    const ts = norm(r.tracking_status);
    let qualifies: boolean;
    if (meta && meta.termsIndex >= 0) {
      qualifies = meta.group === "active" && meta.activeIndex >= 0 && meta.activeIndex >= meta.termsIndex
        && ts !== "passed" && ts !== "excluded" && !NEVER_TERMS_LABELS.has(norm(label));
    } else {
      qualifies = isLenderTermsOrLater(label, r.tracking_status);
    }
    return { label, qualifies, deal };
  };

  const toRow = (r: Row, label: string, deal: Row): TermsConversionDealRow => ({
    deal_id: r.deal_id,
    company: `${deal.company ?? "Unknown deal"} · ${r.name ?? "Funding source"}`,
    value: Number(deal.value) || 0,
    manager: deal.manager ?? null,
    current_stage: label,
    entered_at: enteredAt.get(r.deal_id) ?? "",
    pipeline_id: deal.pipeline_id ?? DEBT_ACTIVE_PIPELINE_ID,
  });

  /** On Deck / Excluded funding sources are out of scope entirely. */
  const isOutOfScope = (label: string, r: Row) => {
    const ts = norm(r.tracking_status);
    if (ts === "excluded" || ts === "on deck") return true;
    const l = norm(label);
    return l === "on deck" || l === "excluded";
  };

  const denominatorDeals: TermsConversionDealRow[] = [];
  const numeratorDeals: TermsConversionDealRow[] = [];
  const perDeal = new Map<string, TermsConversionPerDeal>(kept.map((d) => [d.id, {
    deal_id: d.id, company: d.company ?? "Unknown deal", numerator: 0, denominator: 0, rate: null,
  }]));
  for (const r of rows) {
    const counts = perDeal.get(r.deal_id);
    if (!counts) continue;
    const { label, qualifies, deal } = classify(r);
    if (isOutOfScope(label, r)) continue;
    const row = toRow(r, label, deal);
    denominatorDeals.push(row);
    counts.denominator += 1;
    if (qualifies) {
      numeratorDeals.push(row);
      counts.numerator += 1;
    }
  }
  const dealRates = Array.from(perDeal.values()).map((d) => ({
    ...d, rate: d.denominator > 0 ? d.numerator / d.denominator : null,
  }));
  return { numerator: numeratorDeals.length, denominator: denominatorDeals.length, dealCount: keptIds.length, dealRates, numeratorDeals, denominatorDeals };
}

/** Both averages give each deal with in-scope lenders equal weight. */
export function summarizeTermsConversion(d: Pick<TermsConversionData, "numerator" | "denominator" | "dealCount" | "dealRates">) {
  const eligible = d.dealRates.filter((deal) => deal.denominator > 0);
  const rateSum = eligible.reduce((sum, deal) => sum + deal.numerator / deal.denominator, 0);
  const rate = eligible.length > 0 ? rateSum / eligible.length : null;
  const termSheetSum = eligible.reduce((sum, deal) => sum + deal.numerator, 0);
  const avg = eligible.length > 0 ? termSheetSum / eligible.length : null;
  return {
    rate,
    rateSum,
    termSheetSum,
    eligibleDealCount: eligible.length,
    excludedDealCount: d.dealRates.length - eligible.length,
    value: rate === null ? "—" : `${(rate * 100).toFixed(1)}%`,
    avgTermSheetsPerDeal: avg,
    avgValue: avg === null ? "—" : avg.toFixed(1),
  };
}
