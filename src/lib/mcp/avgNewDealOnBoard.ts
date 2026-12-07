/**
 * sales-dashboard-v2 "Avg. New Deal on Board" tile for get_dashboard_tile_values,
 * with the optional read-only Deal Type filter / breakdown. Same shared query
 * and average as the dashboard tile. Never writes.
 */
import { averageSizedValue, computeStageEntryDeals, fetchStageEntryWindowRows, type AnySupabase } from "../dashboardTiles/stageQueries";
import type { ResolvedPeriod } from "./dashboardPeriods";
import { dealTypeBreakdownKeys, dealTypePredicate, fetchDealTypesByDealId, type DealTypeScope } from "./dealTypeFilter";

function page<T>(rows: T[], include: boolean, offset: number, limit: number) {
  return include ? { rows: rows.slice(offset, offset + limit), rows_total: rows.length } : {};
}

const AVG_NEW_DEAL_TILE = "avg_new_deal_on_board";
/** sales-dashboard-v2 tiles a Deal Type filter cannot apply to (only Avg. New Deal on Board is supported there). */
export const DEAL_TYPE_UNSUPPORTED_SALES_V2_TILES = [
  "sales_calls", "deals_on_board", "proposals_issued", "finserv_sales_calls", "finserv_deals_on_board", "finserv_proposals_issued", "sales_model",
];

/** Avg. New Deal on Board tile; with a Deal Type scope the same deals are narrowed and/or broken down by type. */
export async function avgNewDealOnBoard(sb: AnySupabase, p: ResolvedPeriod, inc: boolean, off: number, lim: number, scope: DealTypeScope | null) {
  const sStart = `${p.start}T00:00:00.000Z`;
  const [ey, em] = p.end.split("-").map(Number);
  const sEnd = new Date(Date.UTC(ey, em, 1)).toISOString();
  const all = computeStageEntryDeals(await fetchStageEntryWindowRows(sb, "ndaneeds-list-sent", sStart, sEnd), true);
  const typesByDeal = scope ? await fetchDealTypesByDealId(sb, all.map((d) => d.deal_id), scope.types) : null;
  const ndaWindow = scope?.filter && typesByDeal ? all.filter((d) => dealTypePredicate(typesByDeal, scope.filter!, scope.match)(d.deal_id)) : all;
  const avg = averageSizedValue(ndaWindow);
  const sized = (deals: typeof all) => deals.map((d) => Number(d.value) || 0).filter((v) => v > 0);
  const details = scope && typesByDeal ? {
    numerator: sized(ndaWindow).reduce((s, v) => s + v, 0), denominator: sized(ndaWindow).length,
    ...(scope.filter ? { deal_type_filter: { values: scope.filter, match: scope.match } } : {}),
    ...(scope.breakdown ? { by_deal_type: Object.fromEntries(dealTypeBreakdownKeys(scope.types).map((k) => {
      const subset = all.filter((d) => dealTypePredicate(typesByDeal, [k.key], scope.match)(d.deal_id));
      const v = averageSizedValue(subset);
      return [k.key, { label: k.label, value: v, numerator: sized(subset).reduce((s, x) => s + x, 0), denominator: sized(subset).length, ...(v == null ? { no_data_reason: "no_sized_deals" } : {}) }];
    })) } : {}),
  } : null;
  return {
    tile_key: AVG_NEW_DEAL_TILE, tile_label: "Avg. New Deal on Board", value: avg, unit: "usd",
    subtitle: avg == null ? "No sized deals in period" : `${ndaWindow.filter((d) => d.value > 0).length} sized deals`,
    definition: `Average deals.value (value > 0 only) of distinct deals with a stage_enter into ndaneeds-list-sent on the Active Pipeline between the first day of the start month and the first day of the month after the end (UTC), test deals excluded.${scope?.filter ? ` Only deals matching the requested Deal Type (${scope.match}).` : ""}`,
    ...(avg == null ? { no_data_reason: "no_sized_deals" } : {}),
    ...(details ? { details } : {}),
    ...page(ndaWindow.map((d) => ({ deal_id: d.deal_id, company: d.company, value: d.value, entered_at: d.changed_at, ...(typesByDeal ? { deal_type: typesByDeal.get(d.deal_id) ?? [] } : {}) })), inc, off, lim),
  };
}
