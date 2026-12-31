/**
 * Master Plan scenarios. Only the Financials tab (base P&L rows) and the Sales Dashboard tab
 * (Debt Advisory + FinServ sections) hold a value per scenario; every other plan row is
 * Operating only. Stored in insights_metric_targets.scenario.
 */
export const PLAN_SCENARIOS = [
  { key: 'operating', label: 'Operating' },
  { key: 'reach', label: 'Reach' },
] as const;
export type PlanScenario = (typeof PLAN_SCENARIOS)[number]['key'];
export const DEFAULT_PLAN_SCENARIO: PlanScenario = 'operating';
export const PLAN_SCENARIO_KEYS = PLAN_SCENARIOS.map((s) => s.key) as [PlanScenario, ...PlanScenario[]];

export const planScenarioLabel = (s: PlanScenario) => PLAN_SCENARIOS.find((x) => x.key === s)?.label ?? s;
export const parsePlanScenario = (raw: string | null | undefined): PlanScenario =>
  PLAN_SCENARIOS.some((s) => s.key === raw) ? (raw as PlanScenario) : DEFAULT_PLAN_SCENARIO;

/** Dashboards whose plan rows sit on the Sales Dashboard tab of the Master Plan. */
export const SALES_SCENARIO_DASHBOARDS = ['finserv-financial-metrics', 'consolidated-debt-pipeline'];

/** Financials section whose rows hold one value shown in every scenario (stored as the Operating row). */
export const SHARED_FINANCIALS_SECTION = 'firm';
/**
 * Debt Service is calculated per plan. DEBT_SERVICE_KEY holds the previously saved shared value (the
 * fallback); a manual override is stored per scenario under DEBT_SERVICE_OVERRIDE_KEY.
 */
export const DEBT_SERVICE_KEY = `plan:financials:${SHARED_FINANCIALS_SECTION}:debt-service`;
export const DEBT_SERVICE_OVERRIDE_KEY = `${DEBT_SERVICE_KEY}-override`;
/** True for rows on a scenario tab that are the same in all scenarios: any scenario view reads and writes the one shared value. */
export const isSharedAcrossScenarios = (metricKey: string) => metricKey.startsWith(`plan:financials:${SHARED_FINANCIALS_SECTION}:`) && metricKey !== DEBT_SERVICE_OVERRIDE_KEY;
/** True when a plan metric key may hold Operating / Reach values (mirrors the database rule). */
export function isScenarioMetricKey(metricKey: string): boolean {
  if (metricKey === DEBT_SERVICE_OVERRIDE_KEY) return true;
  const [ns, tab, section, row] = metricKey.split(':');
  if (ns !== 'plan') return false;
  if (tab === 'financials') return !!row && !row.startsWith('ttm-') && section !== SHARED_FINANCIALS_SECTION;
  return SALES_SCENARIO_DASHBOARDS.includes(tab);
}
/** The scenario a metric key is stored under: the selected one for scenario rows, Operating otherwise. */
export const scenarioForMetricKey = (metricKey: string, scenario: PlanScenario): PlanScenario =>
  isScenarioMetricKey(metricKey) ? scenario : DEFAULT_PLAN_SCENARIO;

/**
 * Reach starts blank: a month with no saved value compares against 0, never against
 * the Operating figure or a legacy seed. Operating values are returned untouched.
 */
export function blankUnsetPlanMonths(
  values: Record<string, Record<string, number>>, scenario: PlanScenario, widgetKeys: string[], years: number[],
): Record<string, Record<string, number>> {
  if (scenario === DEFAULT_PLAN_SCENARIO) return values;
  const out: Record<string, Record<string, number>> = {};
  for (const wk of widgetKeys) {
    const months: Record<string, number> = {};
    for (const y of years) for (let m = 1; m <= 12; m++) months[`${y}-${String(m).padStart(2, '0')}`] = 0;
    out[wk] = { ...months, ...(values[wk] ?? {}) };
  }
  return out;
}

/**
 * Reads every plan-target row of a query, page by page. One response is capped (1,000 rows by
 * default), and a plan holds more than that, so a single unpaged read silently drops cells.
 * `page` must apply a stable order (end with `id`) and `.range(from, to)`.
 */
export async function readAllPlanRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < 100_000; ) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    if (rows.length === 0) return out;
    out.push(...rows);
    from += rows.length;
  }
  throw new Error('Plan read exceeded its bounded page limit');
}

/** Name of the temporary database lock that keeps Operating/Reach unsaved until the scenario-aware app is published. */
export const SCENARIO_PUBLISH_LOCK = 'insights_metric_targets_scenarios_open_after_publish';
/** Plain-language save error: explains the pre-publish lock instead of showing the constraint name. */
export function planSaveErrorMessage(e: { message?: string } | null | undefined): string | undefined {
  return e?.message?.includes(SCENARIO_PUBLISH_LOCK)
    ? 'Operating and Reach plans can be saved once this version of the app is published. Nothing was saved.'
    : e?.message;
}
