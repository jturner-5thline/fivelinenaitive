/**
 * Debt Advisory Metrics → Pipeline Conversion / "Other Metrics" conversion
 * cards and Total Revenue Opportunity. Shared by usePipelineStageMetrics,
 * ConsolidatedDebtPipelineDashboard and the read-only MCP dashboard tool so
 * connector values always equal the tiles. Import-safe; never writes.
 */
import { isExcludedDealName } from "../../utils/excludedDeals";
import {
  DEBT_ACTIVE_PIPELINE_ID, DEBT_IN_DEVELOPMENT_PIPELINE_ID, expandStageLabels,
  type AnySb, type StageEntryMetricOptions,
} from "./debtStageEntry";

export type ConversionStageKey =
  | "proposalIssued" | "finalCreditItems" | "submittedToLenders" | "termsIssued" | "inDueDiligence" | "fundedInvoiced";

/** Every Pipeline Conversion card (numerator ÷ denominator stage), in page order. */
export const PIPELINE_CONVERSION_DEFS: ReadonlyArray<{ title: string; numKey: ConversionStageKey; denKey: ConversionStageKey }> = [
  { title: "Proposal to Signed", numKey: "finalCreditItems", denKey: "proposalIssued" },
  { title: "Signed to Submission", numKey: "submittedToLenders", denKey: "finalCreditItems" },
  { title: "Submission to Terms Issued", numKey: "termsIssued", denKey: "submittedToLenders" },
  { title: "Signed to Terms Issued", numKey: "termsIssued", denKey: "finalCreditItems" },
  { title: "Signed to Terms Signed", numKey: "inDueDiligence", denKey: "finalCreditItems" },
  { title: "Submission to Terms Signed", numKey: "inDueDiligence", denKey: "submittedToLenders" },
  { title: "Terms Issued to Terms Signed", numKey: "inDueDiligence", denKey: "termsIssued" },
  { title: "Terms Signed to Closed", numKey: "fundedInvoiced", denKey: "inDueDiligence" },
  { title: "Deal Signed to Closed & Funded", numKey: "fundedInvoiced", denKey: "finalCreditItems" },
  { title: "Submission to Closed", numKey: "fundedInvoiced", denKey: "submittedToLenders" },
];

/** Conversion cards moved out of Pipeline Conversion into the "Other Metrics" section. */
export const OTHER_METRICS_CONVERSION_TITLES: ReadonlySet<string> = new Set([
  "Signed to Submission",
  "Signed to Terms Issued",
  "Signed to Terms Signed",
  "Submission to Terms Signed",
  "Submission to Closed",
]);

export const CONVERSION_STAGE_LABELS: Record<ConversionStageKey, string> = {
  proposalIssued: "Proposal Issued",
  finalCreditItems: "Signed",
  submittedToLenders: "Submitted",
  termsIssued: "Terms Issued",
  inDueDiligence: "In Due Diligence (Terms Signed)",
  fundedInvoiced: "Closed",
};

const DEBT_PIPES = [DEBT_ACTIVE_PIPELINE_ID, DEBT_IN_DEVELOPMENT_PIPELINE_ID];

/** The trailing-12-month stage-entry metric behind each conversion stage (usePipelineStageMetrics ttmCounts). */
export const TTM_CONVERSION_SPECS: Record<ConversionStageKey, { stages: string[]; pipes: string[]; opts: StageEntryMetricOptions }> = {
  proposalIssued: { stages: ["proposal-issued"], pipes: DEBT_PIPES, opts: {} },
  finalCreditItems: {
    stages: ["final-credit-items", "terms-issued", "in-due-diligence", "funded-invoiced"], pipes: DEBT_PIPES,
    opts: { firstEverInWindow: true, historyPipelineIds: [DEBT_ACTIVE_PIPELINE_ID] },
  },
  submittedToLenders: { stages: ["submitted-to-lenders", "lenders-in-review"], pipes: DEBT_PIPES, opts: {} },
  termsIssued: { stages: ["terms-issued"], pipes: DEBT_PIPES, opts: {} },
  inDueDiligence: { stages: ["in-due-diligence"], pipes: DEBT_PIPES, opts: {} },
  fundedInvoiced: { stages: ["funded-invoiced"], pipes: [DEBT_ACTIVE_PIPELINE_ID], opts: {} },
};

/** Stages whose lifetime entry on the Active Pipeline marks a deal as having reached that step. */
export const LIFETIME_STAGE_GROUPS: Record<ConversionStageKey, string[]> = {
  proposalIssued: ["proposal-issued"],
  finalCreditItems: ["final-credit-items"],
  submittedToLenders: ["submitted-to-lenders", "lenders-in-review"],
  termsIssued: ["terms-issued"],
  inDueDiligence: ["in-due-diligence"],
  fundedInvoiced: ["funded-invoiced"],
};

/** deal_ids that EVER entered each conversion stage on the Active Pipeline (any time). */
export async function fetchLifetimeStageDealIds(sb: AnySb, paginate = false): Promise<Record<ConversionStageKey, Set<string>>> {
  const slugToGroup = new Map<string, ConversionStageKey>();
  const allSlugs: string[] = [];
  for (const [group, slugs] of Object.entries(LIFETIME_STAGE_GROUPS) as Array<[ConversionStageKey, string[]]>) {
    for (const variant of expandStageLabels(slugs)) {
      slugToGroup.set(variant, group);
      allSlugs.push(variant);
    }
  }
  const build = () => sb.from("deal_stage_history").select("deal_id, to_stage")
    .eq("event_type", "stage_enter").eq("pipeline_id", DEBT_ACTIVE_PIPELINE_ID).in("to_stage", allSlugs);
  const rows: Array<{ deal_id: string; to_stage: string }> = [];
  if (paginate) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build().order("id", { ascending: true }).range(from, from + 999);
      if (error) throw error;
      const page = (data ?? []) as typeof rows;
      rows.push(...page);
      if (page.length < 1000) break;
    }
  } else {
    const { data, error } = await build();
    if (error) throw error;
    rows.push(...((data ?? []) as typeof rows));
  }
  const out: Record<ConversionStageKey, Set<string>> = {
    proposalIssued: new Set(), finalCreditItems: new Set(), submittedToLenders: new Set(),
    termsIssued: new Set(), inDueDiligence: new Set(), fundedInvoiced: new Set(),
  };
  for (const r of rows) {
    const g = slugToGroup.get(r.to_stage);
    if (g) out[g].add(r.deal_id);
  }
  return out;
}

/**
 * Cohort conversion: of the deals that entered the denominator stage in the
 * TTM window, those that EVER reached the numerator stage (any time).
 */
export function computeCohortConversion<D extends { deal_id: string; value?: number | null }>(denDeals: D[], reachedNumIds: Set<string>) {
  const numDeals = denDeals.filter((d) => reachedNumIds.has(d.deal_id));
  const numDollars = numDeals.reduce((s, d) => s + (d.value ?? 0), 0);
  const denDollars = denDeals.reduce((s, d) => s + (d.value ?? 0), 0);
  return {
    numDeals,
    numCount: numDeals.length,
    denCount: denDeals.length,
    numDollars,
    denDollars,
    countRate: denDeals.length > 0 ? numDeals.length / denDeals.length : null,
    dollarRate: denDollars > 0 ? numDollars / denDollars : null,
  };
}

// ─── Total Revenue Opportunity ────────────────────────────────────────────
export const TOTAL_REVENUE_OPPORTUNITY_STAGES: readonly string[] = [
  "final-credit-items", "client-strategy-review", "write-up-pending", "submitted-to-lenders",
  "lenders-in-review", "terms-issued", "in-due-diligence",
];

export const TOTAL_REVENUE_OPPORTUNITY_STAGE_LABELS: Record<string, string> = {
  "final-credit-items": "Final Credit Items",
  "client-strategy-review": "Client Strategy Review",
  "write-up-pending": "Write-Up Pending",
  "submitted-to-lenders": "Submitted to Lenders",
  "lenders-in-review": "Lenders in Review",
  "terms-issued": "Terms Issued",
  "in-due-diligence": "In Due Diligence",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

/** Current Active Pipeline deals in Final Credit Items → In Due Diligence, with the earliest "qualified term sheet" milestone due date. */
export async function fetchTotalRevenueOpportunityRows(sb: AnySb): Promise<Row[]> {
  const stageLabels = TOTAL_REVENUE_OPPORTUNITY_STAGES.map((s) => TOTAL_REVENUE_OPPORTUNITY_STAGE_LABELS[s]);
  const stageFilterValues = Array.from(new Set([...TOTAL_REVENUE_OPPORTUNITY_STAGES, ...stageLabels]));
  const { data: rows, error } = await sb.from("deals")
    .select("id, company, value, total_fee, success_fee_percent, retainer_fee, milestone_fee, manager, stage, pipeline_id, created_at, status, projected_close_date")
    .eq("pipeline_id", DEBT_ACTIVE_PIPELINE_ID)
    .in("stage", stageFilterValues);
  if (error) throw error;
  const dealRows = (rows ?? []) as Row[];
  const dealIds = dealRows.map((d) => d.id).filter(Boolean);
  const qtsByDeal = new Map<string, string>();
  if (dealIds.length > 0) {
    const { data: msRows, error: msErr } = await sb.from("deal_milestones").select("deal_id, title, due_date")
      .in("deal_id", dealIds).ilike("title", "%qualified%");
    if (msErr) throw msErr;
    for (const m of (msRows ?? []) as Row[]) {
      const t = String(m.title ?? "").toLowerCase();
      if (!t.includes("term")) continue;
      const dd = m.due_date as string | null;
      if (!dd) continue;
      const existing = qtsByDeal.get(m.deal_id);
      if (!existing || dd < existing) qtsByDeal.set(m.deal_id, dd);
    }
  }
  return dealRows.map((d) => ({ ...d, __qts_due_date: qtsByDeal.get(d.id) ?? null }));
}

/** Total fee per deal (stored total_fee, else value × success fee %), excluding closed/on-hold/archived and test deals. */
export function computeTotalRevenueOpportunity(rows: Row[]) {
  const excludedStatuses = new Set(["closed-won", "closed-lost", "on-hold", "archived"]);
  const deals = rows
    .filter((d) => {
      const status = String(d.status ?? "").toLowerCase();
      if (excludedStatuses.has(status)) return false;
      if (isExcludedDealName(d.company)) return false;
      return true;
    })
    .map((d) => {
      const stored = Number(d.total_fee);
      const totalFee = Number.isFinite(stored) && stored > 0
        ? stored
        : (() => {
            const v = Number(d.value) || 0;
            const pctRaw = Number(d.success_fee_percent);
            if (!Number.isFinite(pctRaw) || pctRaw <= 0) return 0;
            const pct = pctRaw > 1 ? pctRaw / 100 : pctRaw;
            return v * pct;
          })();
      const retainerRaw = Number(d.retainer_fee);
      const retainer = Number.isFinite(retainerRaw) && retainerRaw > 0 ? retainerRaw : 0;
      const milestoneRaw = Number(d.milestone_fee);
      const milestone = Number.isFinite(milestoneRaw) && milestoneRaw > 0 ? milestoneRaw : 0;
      const closing = Math.max(0, totalFee - milestone);
      return {
        deal_id: d.id as string,
        company: (d.company ?? "—") as string,
        value: totalFee,
        manager: (d.manager ?? null) as string | null,
        current_stage: d.stage as string,
        entered_at: d.created_at as string,
        pipeline_id: (d.pipeline_id ?? "") as string,
        retainer_fee: retainer,
        milestone_fee: milestone,
        closing_fee: closing,
        projected_close_date: (d.projected_close_date ?? null) as string | null,
        qts_due_date: (d.__qts_due_date ?? null) as string | null,
      };
    });
  return { count: deals.length, dollarVolume: deals.reduce((s, d) => s + (d.value || 0), 0), deals };
}
