/**
 * Lender Intelligence dashboard tiles for the read-only get_dashboard_tile_values
 * tool: Active Lenders, New Qualified Lenders and the two email-response tiles. Uses the same shared
 * calculation as LenderAnalyticsDialog / useNewQualifiedLenders
 * (src/lib/dashboardTiles/lenderIntelligence). Never writes.
 */
import { isExcludedDealName } from "../../utils/excludedDeals";
import type { AnySb } from "../dashboardTiles/debtStageEntry";
import { fetchLenderResponsiveness, lenderResponsivenessTiles } from "../dashboardTiles/lenderResponsiveness";
import {
  buildStageLabelMaps, computeDealSentAt, countActiveLenders, fetchLenderIntelligenceData, loadNewQualifiedLenders,
  selectLenderIntelligenceRows,
} from "../dashboardTiles/lenderIntelligence";
import { zonedTime, type ResolvedPeriod } from "./dashboardPeriods";
import type { DashboardTile } from "./debtAdvisoryTiles";

export const LENDER_INTEL_TZ = "America/Chicago";

/** Period bounds as the dashboard builds them: start 00:00:00.000 → end 23:59:59.999 in the team's time zone. */
export function lenderIntelBounds(p: ResolvedPeriod) {
  const start = zonedTime(p.start, "00:00:00", LENDER_INTEL_TZ);
  const end = new Date(zonedTime(p.end, "23:59:59", LENDER_INTEL_TZ).getTime() + 999);
  return { start, end };
}

export async function lenderIntelligenceTiles(
  sb: AnySb, companyId: string, periods: ResolvedPeriod[], inc: boolean, off: number, lim: number,
) {
  const { dealLenders, deals, stageConfigs, history } = await fetchLenderIntelligenceData(sb);
  const maps = buildStageLabelMaps(stageConfigs);
  const dealCompanyById = new Map<string, string | null>();
  const dealMap = new Map<string, { company: string | null; company_id: string | null }>();
  for (const d of deals) {
    dealCompanyById.set(d.id, d.company_id ?? null);
    if (isExcludedDealName(d.company)) continue;
    dealMap.set(d.id, { company: d.company ?? null, company_id: d.company_id ?? null });
  }
  const dealSentAt = computeDealSentAt(history, dealCompanyById, maps);
  const tz = `Period boundaries are ${LENDER_INTEL_TZ} local time (start 00:00:00 → end 23:59:59.999), as the dashboard builds them in the viewer's browser.`;
  const pageRows = <T,>(rows: T[]) => (inc ? { rows: rows.slice(off, off + lim), rows_total: rows.length } : {});

  const out = [];
  for (const p of periods) {
    const { start, end } = lenderIntelBounds(p);
    const scoped = selectLenderIntelligenceRows({
      dealLenders: dealLenders as Array<{ deal_id: string; name: string | null; stage: string | null; excluded_at: string | null }>,
      dealMap, dealSentAt, startMs: start.getTime(), endMs: end.getTime(), maps, lenderNameSet: null,
    });
    const active = countActiveLenders(scoped);
    const byLender = new Map<string, { funding_source: string; deals: Set<string>; deal_names: Set<string> }>();
    for (const r of scoped) {
      const display = (r.dl.name || "").trim() || "Unknown";
      const key = display.toLowerCase();
      const agg = byLender.get(key) ?? { funding_source: display, deals: new Set<string>(), deal_names: new Set<string>() };
      agg.deals.add(r.dl.deal_id);
      if (r.deal.company) agg.deal_names.add(r.deal.company);
      byLender.set(key, agg);
    }
    const activeRows = Array.from(byLender.values())
      .map((a) => ({ funding_source: a.funding_source, deal_count: a.deals.size, deals: Array.from(a.deal_names).sort() }))
      .sort((a, b) => b.deal_count - a.deal_count || a.funding_source.localeCompare(b.funding_source));

    const qualified = await loadNewQualifiedLenders(sb, companyId, start.toISOString(), end.toISOString());

    const tiles: DashboardTile[] = [
      {
        section: "kpis", tile_key: "active_lenders", tile_label: "Active Lenders", value: active.count, unit: "count",
        subtitle: "across all deals",
        definition: `Distinct funding sources (trimmed, case-insensitive name) on deal funding-source rows whose deal first entered Lenders in Review (or, when it never did, Terms Issued) within the period, excluding funding sources excluded from the deal, funding sources currently On Deck and test deals; each funding source counts once however many deals or sub-periods it spans. ${tz}`,
        ...(active.count === 0 ? { no_data_reason: "no_deals_sent_to_lenders_in_period" } : {}),
        details: { deal_funding_source_rows: scoped.length, deals_sent: new Set(scoped.map((r) => r.dl.deal_id)).size },
        ...pageRows(activeRows),
      },
      {
        section: "kpis", tile_key: "new_qualified_lenders", tile_label: "New Qualified Lenders", value: qualified.length, unit: "count",
        subtitle: "added or contact updated → on a deal within 2 weeks",
        definition: `Funding sources in this workspace that were added to the directory or had primary-contact details changed within the period and were then attached to a deal within 14 days (the attachment also inside the period), counted once per funding source at its earliest qualifying event; bulk-import batches (one created timestamp shared by 3 or more deals) and excluded attachments never count. ${tz}`,
        ...(qualified.length === 0 ? { no_data_reason: "no_qualifying_lenders_in_period" } : {}),
        ...pageRows(qualified.map((q) => ({
          lender_id: q.lender_id, funding_source: q.lender_name, trigger: q.trigger_kind, trigger_at: q.trigger_at,
          deal_id: q.deal_id, deal: q.deal_company, attached_at: q.deal_added_at,
        }))),
      },
    ];
    const figures = await fetchLenderResponsiveness(sb, companyId, p.start, p.end);
    for (const t of lenderResponsivenessTiles(figures)) {
      tiles.push({
        section: "kpis", tile_key: t.tile_key, tile_label: t.tile_label, value: t.value, unit: t.unit, subtitle: t.subtitle,
        definition: `${t.definition} Emails are bucketed by send date in ${LENDER_INTEL_TZ}; only stored email is counted.`,
        ...(t.value === null ? { no_data_reason: figures.emails_sent === 0 ? "no_lender_emails_recorded_in_period" : "no_replies_in_period" } : {}),
        details: { ...figures, includes_backfilled: t.includes_backfilled },
      });
    }
    out.push({ period: p.period, start: p.start, end: p.end, tiles });
  }
  return out;
}
