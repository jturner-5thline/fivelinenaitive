import { z } from 'zod';
import { masterPlanQuarterlyRule, ytdRowFor, VISIBLE_ENTRIES, ENTITY_TAB, ENTITY_TAB_KEYS, ENTITY_TAB_LABELS } from '@/components/metrics/dashboards/plans/masterPlanTabs';
import { FINANCIAL_YEARS, FINANCIAL_SEGMENTS, financialRowsFor, financialMetricKey, financialPeriods, financialSections, financialCalcRowsFor, FINANCIAL_FIRM_SECTION, YTD_ROW_PREFIX, YTD_CALC_DESCRIPTION, computeTtmSum, computeYtdSum, deriveQuarterValue, linkedSourceLabel, liveLink, quarterRuleText, readLinkedSource, LIQUIDITY_CHART_LINK, type FinancialRowDef, type QuarterRule } from '@/components/metrics/dashboards/plans/financialsPlan';
import { DEBT_ROWS, DEBT_SCHEDULE_SECTION, DEBT_SERVICE_CALC_TEXT, NON_NEGATIVE_MESSAGE, calculatedDebtService, debtCalcText, debtMetricKey, debtPeriodValue, debtQuarterRule, financialsCellLabel, isNonNegativePlanKey, resolveDebtService, DEBT_GROUPS, type DebtGet } from '@/components/metrics/dashboards/plans/debtSchedule';
import { buildPlanMetricKey } from '@/components/metrics/dashboards/plans/plannableWidgetsRegistry';
import { BRAND_ROWS, BRAND_TAB, BRAND_TAB_LABEL, brandCell, brandMetricKey, brandPeriods, brandRollupText, brandRowFor, brandValueError, isBrandMetricKey, periodCadence, type BrandFormat, type BrandRollup, type Cadence } from '@/components/metrics/dashboards/plans/brandAwarenessPlan';
import { HEADCOUNT_COMPANY_ID, HEADCOUNT_UNITS, headcountMonthlyTotal, headcountSummary } from '@/lib/monthlyHeadcount';
import { DEFAULT_PLAN_SCENARIO, DEBT_SERVICE_KEY, DEBT_SERVICE_OVERRIDE_KEY, isScenarioMetricKey, isSharedAcrossScenarios, scenarioForMetricKey, type PlanScenario } from '@/lib/planScenario';
import type { supabaseForUser } from './supabase';

/** Master Plan tabs that hold a value per scenario; every other tab is Operating only. */
export const SCENARIO_TAB_KEYS = ['financials', 'sales-dashboard'];

export { HEADCOUNT_COMPANY_ID };
const planYears = `(${FINANCIAL_YEARS.join('|')})`;
/** Month or quarter on every tab; half-year (YYYY-Hn) and year (YYYY) only on Brand Awareness rows. */
export const planPeriod = z.string().regex(new RegExp(`^${planYears}(-(0[1-9]|1[0-2]|Q[1-4]|H[12]))?$`));
export const PLAN_PERIOD_TYPES = ['monthly', 'quarterly', 'semiannual', 'annual', 'both'] as const;
export type PlanPeriodType = (typeof PLAN_PERIOD_TYPES)[number];
export const headcountMonth = z.string().regex(new RegExp(`^${planYears}-(0[1-9]|1[0-2])$`));
export const headcountValue = z.number().finite().min(0).max(9999.99).refine(n => Math.abs(n * 100 - Math.round(n * 100)) < 1e-7, 'Use at most two decimal places').nullable();

export function masterPlanCatalog() {
  type CatalogRow = { key: string; label: string; format: string; unit?: string; group?: string; shared_across_scenarios?: boolean; override_metric_key?: string; metric_key: string; metric_keys: string[]; linked_dashboards: string[]; editable: boolean; derived?: true; source_metric_key?: string | null; calculation?: string; quarterly_rule?: QuarterRule; linked_source?: { label: string; status: string; source_metric_key: string | null }; cadence?: Cadence; rollup?: BrandRollup };
  const finRow = (seg: string, r: FinancialRowDef): CatalogRow => {
    const metric_key = financialMetricKey(seg, r.key);
    const base = { key: r.key, label: r.label, format: r.format, metric_key, linked_dashboards: [] as string[] };
    // Rows with a live linked source are never entered: no stored keys, read-only.
    const link = liveLink(r);
    if (link) return { ...base, metric_keys: [], editable: false, derived: true, source_metric_key: link.sourceMetricKey, quarterly_rule: r.quarterly ?? 'last-month', linked_source: { label: link.label, status: link.status, source_metric_key: link.sourceMetricKey }, calculation: `${linkedSourceLabel(link)}. Read-only; quarterly = ${quarterRuleText(r.quarterly ?? 'last-month')}` };
    if (r.quarterly) return { ...base, metric_keys: [metric_key], editable: true, quarterly_rule: r.quarterly, calculation: `Monthly cells are entered; quarterly cells are read-only = ${quarterRuleText(r.quarterly)}` };
    return { ...base, metric_keys: [metric_key], editable: true };
  };
  // Calculated YTD and TTM sums: read-only, never stored, rejected by writes. Each YTD row sits before its TTM pair.
  const sumRows = (seg: string): CatalogRow[] => financialCalcRowsFor(seg).map(r => ({ key: r.key, label: r.label, format: r.format, metric_key: financialMetricKey(seg, r.key), metric_keys: [], linked_dashboards: [], editable: false, derived: true, source_metric_key: financialMetricKey(seg, r.source), calculation: r.calc === 'ytd' ? YTD_CALC_DESCRIPTION : 'Sum of trailing 12 months (monthly) or 4 quarters (quarterly) of the source row; 2027 onward' }));
  // Debt Service is the one firm row with a value per plan: writes go to its override.
  const firmRow = (r: FinancialRowDef): CatalogRow => {
    const row = finRow(FINANCIAL_FIRM_SECTION.key, r);
    if (row.metric_key !== DEBT_SERVICE_KEY) return { ...row, shared_across_scenarios: true };
    return { ...row, shared_across_scenarios: false, metric_keys: [DEBT_SERVICE_OVERRIDE_KEY], override_metric_key: DEBT_SERVICE_OVERRIDE_KEY, calculation: `Per plan. Each month shows the manual override if set, else ${DEBT_SERVICE_CALC_TEXT} when any Debt Schedule payment is entered that month, else the previously saved shared value. Writing sets the override for the requested scenario only; null removes it. Quarter = sum of the displayed months` };
  };
  const financialSectionsList = financialSections('base').map(s => s.key === FINANCIAL_FIRM_SECTION.key
    ? { key: s.key, label: s.label, note: 'OPEX: Core, OPEX: Discretionary and Partner Comp are the same in all scenarios; Debt Service is by plan.', rows: financialRowsFor(s.key, 'base').map(firmRow) }
    : { key: s.key, label: s.label, rows: [...financialRowsFor(s.key, 'base').map(r => finRow(s.key, r)), ...sumRows(s.key)] });
  const debtSection = { key: DEBT_SCHEDULE_SECTION.key, label: DEBT_SCHEDULE_SECTION.label, rows: DEBT_ROWS.map((r): CatalogRow => {
    const metric_key = debtMetricKey(r.key);
    const rule = debtQuarterRule(r);
    const base = { key: r.key, label: r.label, format: 'currency', metric_key, linked_dashboards: [] as string[], quarterly_rule: rule, group: DEBT_GROUPS.find(g => g.rows.includes(r))?.label ?? 'Totals' };
    if (r.sumOf) return { ...base, metric_keys: [], editable: false, derived: true, calculation: `${debtCalcText(r)}, ignoring blanks; quarterly = ${quarterRuleText(rule)}` };
    return { ...base, metric_keys: [metric_key], editable: true, calculation: `Entered monthly, separately per plan; quarterly = ${quarterRuleText(rule)}` };
  }) };
  const financials = { key: 'financials', label: 'Financials', sections: [...financialSectionsList, debtSection] };
  const kpiRows = FINANCIAL_SEGMENTS.map(s => ({ key: s.key, label: s.label, rows: financialRowsFor(s.key, 'ttm').map(r => finRow(s.key, r)) }));
  const sections = VISIBLE_ENTRIES.map(([dk, def]) => ({ key: dk as string, label: ENTITY_TAB_LABELS[dk] ?? def.label, rows: def.widgets.flatMap(w => {
    const linked = VISIBLE_ENTRIES.filter(([, d]) => d.widgets.some(x => x.key === w.key));
    // Sales Dashboard YTD rows follow their source row; calculated, never stored.
    const ytd = ytdRowFor(dk, w);
    const quarterly_rule = masterPlanQuarterlyRule(dk, w.key);
    const ytdRows: CatalogRow[] = ytd ? [{ key: ytd.key, label: ytd.label, format: w.format as string, metric_key: buildPlanMetricKey(dk, ytd.key), metric_keys: [], linked_dashboards: [], editable: false, derived: true, source_metric_key: buildPlanMetricKey(dk, w.key), calculation: YTD_CALC_DESCRIPTION }] : [];
    return [<CatalogRow>{ ...(quarterly_rule ? { quarterly_rule, calculation: 'Monthly cells are entered; quarterly cells are read-only = sum of the 3 months in the quarter' } : {}), key: w.key, label: w.label, format: w.format as string, ...(w.unit ? { unit: w.unit } : {}), metric_key: buildPlanMetricKey(dk, w.key), metric_keys: linked.map(([k]) => buildPlanMetricKey(k, w.key)), linked_dashboards: linked.length > 1 ? linked.map(([, d]) => d.label) : [], editable: true }, ...ytdRows];
  }) }));
  // Single plan; each row's cadence is a saved setting (the default is shown here).
  const brandRows: CatalogRow[] = BRAND_ROWS.map(r => ({ key: r.key, label: r.label, format: r.format, metric_key: brandMetricKey(r.key), metric_keys: [brandMetricKey(r.key)], linked_dashboards: [], editable: true, cadence: r.defaultCadence, rollup: r.rollup, calculation: `Entered only in periods matching the cadence; longer periods: ${brandRollupText(r)}` }));
  const brand = { key: BRAND_TAB, label: BRAND_TAB_LABEL, sections: [{ key: BRAND_TAB, label: BRAND_TAB_LABEL, rows: brandRows }] };
  return [financials, { key: ENTITY_TAB, label: 'KPIs & Metrics', sections: kpiRows }, { key: 'sales-dashboard', label: 'Sales Dashboard', sections: sections.filter(s => ENTITY_TAB_KEYS.includes(s.key)) }, ...sections.filter(s => !ENTITY_TAB_KEYS.includes(s.key)).map(s => ({ key: s.key, label: VISIBLE_ENTRIES.find(([k]) => k === s.key)?.[1].label ?? s.label, sections: [s] })), brand];
}

export function normalizeTargetUpdates(updates: Array<{ metric_key: string; period: string; value: number | null }>, scenario: PlanScenario = DEFAULT_PLAN_SCENARIO) {
  const rows = masterPlanCatalog().flatMap(t => t.sections.flatMap(s => s.rows));
  const byKey = new Map(rows.map(r => [r.metric_key, r]));
  // The override key can be written directly too: it is the same cell as Debt Service.
  byKey.set(DEBT_SERVICE_OVERRIDE_KEY, byKey.get(DEBT_SERVICE_KEY)!);
  const result = new Map<string, { metric_key: string; metric_label: string; period: string; value: number | null }>();
  for (const u of updates) {
    planPeriod.parse(u.period);
    const row = byKey.get(u.metric_key);
    if (!row) throw new Error(`Unknown Master Plan metric: ${u.metric_key}`);
    if (row.linked_source) throw new Error(`${u.metric_key} is a linked read-only row (${row.linked_source.label}) and cannot be written`);
    if (!row.editable) throw new Error(`${u.metric_key} is a calculated row and cannot be written`);
    if (u.value != null && u.value < 0 && isNonNegativePlanKey(row.metric_key)) throw new Error(`${u.metric_key}: ${NON_NEGATIVE_MESSAGE}`);
    const brandRow = brandRowFor(u.metric_key);
    // The database also checks that the period matches the row's saved cadence.
    if (brandRow && u.value != null) { const problem = brandValueError(brandRow, u.value); if (problem) throw new Error(`${u.metric_key}: ${problem}`); }
    if (!brandRow && !['monthly', 'quarterly'].includes(periodCadence(u.period) ?? '')) throw new Error(`${u.metric_key}: half-year and year periods apply only to Brand Awareness rows`);
    // Shared rows accept a write from any scenario: it updates the one stored value.
    if (scenario !== DEFAULT_PLAN_SCENARIO && !isScenarioMetricKey(row.metric_key) && !isSharedAcrossScenarios(row.metric_key)) throw new Error(`${u.metric_key} is on a single-plan tab: Reach applies only to Financials and Sales Dashboard rows`);
    if (row.metric_key === 'plan:consolidated-debt-pipeline:sales-calls' && u.value != null && !Number.isInteger(u.value)) throw new Error('Sales calls must be a whole number');
    if (row.quarterly_rule && u.period.includes('Q')) throw new Error(`${u.metric_key} is entered monthly; its quarterly value is calculated: ${quarterRuleText(row.quarterly_rule)}`);
    for (const key of row.metric_keys) {
      // Operating/Reach never spill into a linked row on a single-plan tab.
      if (scenario !== DEFAULT_PLAN_SCENARIO && !isScenarioMetricKey(key) && !isSharedAcrossScenarios(key)) continue;
      const id = `${key}|${u.period}`;
      const prev = result.get(id);
      if (prev && prev.value !== u.value) throw new Error(`Conflicting values for linked metric ${key} ${u.period}`);
      const tab = VISIBLE_ENTRIES.find(([k]) => key.startsWith(`plan:${k}:`));
      const label = brandRow ? `${BRAND_TAB_LABEL} · ${brandRow.label}` : tab ? `${tab[1].label} · ${tab[1].widgets.find(w => key === buildPlanMetricKey(tab[0], w.key))?.label}` : (() => {
        const [, , segment, metric] = key.split(':');
        return financialsCellLabel(segment, metric);
      })();
      result.set(id, { metric_key: key, metric_label: label, period: u.period, value: u.value });
    }
  }
  if (result.size > 2000) throw new Error('Batch exceeds 2,000 cells after linked metric expansion');
  return [...result.values()];
}

/** Cadence changes for Brand Awareness rows, sent to the save RPC ahead of any values in the same batch. */
export function normalizeCadenceChanges(changes: Array<{ metric_key: string; cadence: Cadence }>, scenario: PlanScenario = DEFAULT_PLAN_SCENARIO) {
  const seen = new Set<string>();
  return changes.map(c => {
    if (!brandRowFor(c.metric_key)) throw new Error(`Cadence applies only to Brand Awareness rows: ${c.metric_key}`);
    if (scenario !== DEFAULT_PLAN_SCENARIO) throw new Error('Brand Awareness has a single plan: Reach applies only to Financials and Sales Dashboard rows');
    if (seen.has(c.metric_key)) throw new Error(`Cadence given twice for ${c.metric_key}`);
    seen.add(c.metric_key);
    return { metric_key: c.metric_key, cadence: c.cadence };
  });
}

export async function assertMasterPlanAccess(sb: ReturnType<typeof supabaseForUser>, write = false) {
  // Verify the token with the auth server, then scope membership to that user.
  const { data: auth, error: authError } = await sb.auth.getUser();
  if (authError || !auth.user) throw new Error('Not authenticated');
  const { data: membership, error: memberError } = await sb.from('company_members').select('company_id').eq('company_id', HEADCOUNT_COMPANY_ID).eq('user_id', auth.user.id).maybeSingle();
  if (memberError || !membership) throw new Error('Master Plan requires 5th Line workspace membership');
  if (write && !['jturner@5thline.co', 'jmoffitt@5thline.co', 'ffustinoni@5thline.co'].includes(auth.user.email?.toLowerCase() ?? '')) throw new Error('Master Plan editor access required');
}

export type PlanTarget = { metric_key: string; period_month: string; target_value: number | null; updated_at?: string; scenario?: string | null };
export type HeadcountRecord = { realm_id: string; month: string; headcount: number | null };
export function buildMasterPlan(targets: PlanTarget[], headcount: HeadcountRecord[], year: number | undefined, periodType: PlanPeriodType, tab?: string, scenario: PlanScenario = DEFAULT_PLAN_SCENARIO, cadences: Partial<Record<string, Cadence>> = {}) {
  const years = year ? [year] : [...FINANCIAL_YEARS];
  // Half-year and year periods exist only on Brand Awareness.
  const basicTypes: Array<'monthly' | 'quarterly'> = periodType === 'both' ? ['monthly', 'quarterly'] : periodType === 'monthly' || periodType === 'quarterly' ? [periodType] : [];
  const periods = years.flatMap(y => basicTypes.flatMap(m => financialPeriods(y, m).map(p => ({ ...p, period_type: m }))));
  // Scenario rows read the requested scenario; every other row reads Operating. Nothing crosses scenarios.
  const saved = new Map(targets.filter(t => (t.scenario ?? DEFAULT_PLAN_SCENARIO) === scenarioForMetricKey(t.metric_key, scenario)).map(t => [`${t.metric_key}|${t.period_month}`, t]));
  const stored = (key: string, month: string) => saved.get(`${key}|${month}`);
  // Debt Schedule and Debt Service read only the requested plan (plus the shared saved Debt Service rows).
  const debtGet: DebtGet = (rowKey, month) => stored(debtMetricKey(rowKey), month)?.target_value;
  const debtService = (month: string) => resolveDebtService(stored(DEBT_SERVICE_OVERRIDE_KEY, month)?.target_value, calculatedDebtService(month, debtGet), stored(DEBT_SERVICE_KEY, month)?.target_value);
  const tabs = masterPlanCatalog().filter(t => t.key !== BRAND_TAB).map(t => ({ ...t, has_scenarios: SCENARIO_TAB_KEYS.includes(t.key), scenario: SCENARIO_TAB_KEYS.includes(t.key) ? scenario : DEFAULT_PLAN_SCENARIO, columns: periods, sections: t.sections.map(s => ({ ...s, rows: s.rows.map(r => ({ ...r, cells: periods.map(p => {
    const monthly = (key: string | null | undefined) => (k: string) => (key ? saved.get(`${key}|${k}`)?.target_value ?? null : null);
    const quarter = p.period_type === 'quarterly';
    // Linked rows read their source per scenario (blank in every scenario until the source is connected).
    const linkedMonth = (k: string) => readLinkedSource(LIQUIDITY_CHART_LINK, { scenario, segment: s.key, period: k });
    if (s.key === DEBT_SCHEDULE_SECTION.key && r.derived) return { period: p.key, value: debtPeriodValue(r.key, p.key, debtGet), updated_at: null, editable: false, derived: true, linked_value_conflict: false, stored_values: [] };
    if (r.metric_key === DEBT_SERVICE_KEY) {
      if (quarter) return { period: p.key, value: deriveQuarterValue('sum-months', m => debtService(m).value, p.key), updated_at: null, editable: false, derived: true, linked_value_conflict: false, stored_values: [] };
      const shown = debtService(p.key);
      const override = stored(DEBT_SERVICE_OVERRIDE_KEY, p.key);
      const shared = stored(DEBT_SERVICE_KEY, p.key);
      const from = shown.source === 'override' ? override : shown.source === 'saved' ? shared : undefined;
      return { period: p.key, value: shown.value, source: shown.source, calculated_value: shown.calculated, override_value: shown.override, updated_at: from?.updated_at ?? null, editable: true, derived: shown.source === 'calculated', linked_value_conflict: false, stored_values: [shared, override].filter((v): v is PlanTarget => Boolean(v)).map(v => ({ metric_key: v.metric_key, value: v.target_value })) };
    }
    if (r.linked_source) return { period: p.key, value: quarter ? deriveQuarterValue(r.quarterly_rule ?? 'last-month', linkedMonth, p.key) : linkedMonth(p.key), updated_at: null, editable: false, derived: true, linked: true, linked_value_conflict: false, stored_values: [] };
    if (r.quarterly_rule && quarter) return { period: p.key, value: deriveQuarterValue(r.quarterly_rule, monthly(r.metric_key), p.key), updated_at: null, editable: false, derived: true, linked_value_conflict: false, stored_values: [] };
    if (r.derived && r.key.startsWith(YTD_ROW_PREFIX)) return { period: p.key, value: computeYtdSum(monthly(r.source_metric_key), p.key), updated_at: null, editable: false, derived: true, linked_value_conflict: false, stored_values: [] };
    if (r.derived) return { period: p.key, value: computeTtmSum(k => saved.get(`${r.source_metric_key}|${k}`)?.target_value ?? null, p.key), updated_at: null, editable: false, derived: true, linked_value_conflict: false, stored_values: [] };
    // Match the dialog's shared widget last-row-wins precedence, while exposing conflicts.
    const variants = r.metric_keys.map(k => saved.get(`${k}|${p.key}`)).filter((v): v is PlanTarget => Boolean(v));
    const current = variants.at(-1);
    return { period: p.key, value: current?.target_value ?? null, updated_at: current?.updated_at ?? null, editable: true, linked_value_conflict: new Set(variants.map(v => v.target_value)).size > 1, stored_values: variants.map(v => ({ metric_key: v.metric_key, value: v.target_value })) };
  }) })) })) }));
  const hc = new Map(headcount.map(h => [`${h.realm_id}|${h.month.slice(0, 7)}`, h.headcount]));
  const monthly = (id: string, month: string) => hc.get(`${id}|${month}`) ?? null;
  const total = (month: string) => headcountMonthlyTotal(HEADCOUNT_UNITS.map(u => { const v = monthly(u.realmId, month); return v === null ? '' : String(v); }));
  const hcRows = [...HEADCOUNT_UNITS.map(u => ({ key: u.realmId, label: u.label, name: u.name, editable: true })), { key: 'total', label: 'Total', name: 'Firm total (minus duplicate)', editable: false }].map(r => {
    const value = (month: string) => r.key === 'total' ? total(month) : monthly(r.key, month);
    const average = (months: string[]) => headcountSummary(months.map(m => { const v = value(m); return v === null ? '' : String(v); })).average;
    return { ...r, format: 'headcount', cells: periods.map(p => ({ period: p.key, value: p.period_type === 'monthly' ? value(p.key) : average([1, 2, 3].map(i => `${p.key.slice(0, 4)}-${String((Number(p.key.at(-1)) - 1) * 3 + i).padStart(2, '0')}`)), editable: r.editable && p.period_type === 'monthly', derived: !r.editable || p.period_type === 'quarterly' })), annual_averages: years.map(y => ({ year: y, value: average(financialPeriods(y, 'monthly').map(p => p.key)) })) };
  });
  // Brand Awareness: every period type, each row entered at its saved cadence; longer periods follow its rollup.
  const brandColumns = years.flatMap(y => brandPeriods(y)).filter(p => periodType === 'both' || p.period_type === periodType);
  const brandCatalog = masterPlanCatalog().find(t => t.key === BRAND_TAB)!;
  const brandTab = { ...brandCatalog, has_scenarios: false, scenario: DEFAULT_PLAN_SCENARIO, columns: brandColumns, sections: brandCatalog.sections.map(s => ({ ...s, rows: s.rows.map(r => {
    const def = brandRowFor(r.metric_key)!;
    const cadence = cadences[r.metric_key] ?? def.defaultCadence;
    return { ...r, cadence, cells: brandColumns.map(p => {
      const cell = brandCell(def, cadence, p.key, k => saved.get(`${r.metric_key}|${k}`)?.target_value);
      const entered = cell.kind === 'entry' ? saved.get(`${r.metric_key}|${p.key}`) : undefined;
      return { period: p.key, value: cell.value, updated_at: entered?.updated_at ?? null, editable: cell.kind === 'entry', derived: cell.kind === 'rollup', applicable: cell.kind !== 'none', linked_value_conflict: false, stored_values: entered ? [{ metric_key: r.metric_key, value: entered.target_value }] : [] };
    }) };
  }) })) };
  const basicTabs = [tabs[0], tabs[1], { key: 'headcount', label: 'Headcount', has_scenarios: false, scenario: DEFAULT_PLAN_SCENARIO, columns: periods, sections: [{ key: 'units', label: 'Unit', rows: hcRows }] }, ...tabs.slice(2)];
  const selectedTab = tab === 'kpis' ? ENTITY_TAB : tab;
  if (!basicTypes.length && selectedTab && selectedTab !== 'all' && selectedTab !== BRAND_TAB) throw new Error('Semiannual and annual periods apply only to the brand-awareness tab');
  const allTabs = basicTypes.length ? [...basicTabs, brandTab] : [brandTab];
  if (selectedTab && selectedTab !== 'all' && !allTabs.some(t => t.key === selectedTab)) throw new Error('Unknown Master Plan tab');
  return { company_id: HEADCOUNT_COMPANY_ID, scenario, scenario_tabs: SCENARIO_TAB_KEYS, years, period_type: periodType, row_titles_editable: false, tabs: allTabs.filter(t => !selectedTab || selectedTab === 'all' || t.key === selectedTab) };
}