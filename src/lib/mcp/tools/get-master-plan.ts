import { FINANCIAL_YEARS } from '@/components/metrics/dashboards/plans/financialsPlan';
import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { requireAuth, supabaseForUser, textResult, errorResult } from '../supabase';
import { PLAN_SCENARIO_KEYS, DEFAULT_PLAN_SCENARIO } from '@/lib/planScenario';
import { BRAND_TAB, type Cadence } from '@/components/metrics/dashboards/plans/brandAwarenessPlan';
import { assertMasterPlanAccess, buildMasterPlan, HEADCOUNT_COMPANY_ID, PLAN_PERIOD_TYPES, type PlanTarget, type HeadcountRecord } from '../masterPlan';

export default defineTool({
  name: 'get_master_plan',
  title: 'Read the complete Master Plan spreadsheet',
  description: 'Rows with unit="months" (Debt Advisory Conversion Timing) hold month values. Read saved Financials, KPIs & Metrics, Sales Dashboard, Sales & BD ROI and Headcount cells, exact row titles, linked metric keys, formats, monthly and quarterly columns. Row titles are code-defined and read-only; quarterly headcount and totals are derived. Financials Cashflow from Ops is entered monthly (quarter = sum of its months); Ending Cash Balance (every unit section, plan:financials:<section>:ending-cash-balance) is entered monthly until the Liquidity chart is connected, and Consolidated / Parent also has Adjusted Free Cash Balance (plan:financials:consolidated:adjusted-free-cash-balance) directly under it; for both, quarter = last month (not a sum) and there are no YTD or TTM rows. Below the unit sections, Financials has the firm-level section OPEX & Partner Comp (section key firm; metric keys plan:financials:firm:opex-core, plan:financials:firm:opex-discretionary, plan:financials:firm:debt-service, plan:financials:firm:partner-comp): entered monthly, quarter = sum of its months, no YTD or TTM rows, not part of any unit section and not rolled into any other row. OPEX: Core, OPEX: Discretionary and Partner Comp hold one value returned identically for every scenario (row shared_across_scenarios true). Debt Service is calculated per scenario: each monthly cell returns the displayed value with source = override (manual override for that scenario), calculated (Total Debt Payments minus Credit Cards Expense Payments, when any Debt Schedule payment is entered that month) or saved (the previously saved shared value), plus calculated_value and override_value; its quarter is the sum of the displayed months. Financials ends with the firm-level Debt Schedule section (section key debt-schedule, metric keys plan:financials:debt-schedule:<row-key>), stored separately for Operating and Reach with no fallback between them: balance and payments rows entered monthly, calculated read-only totals for Credit Cards payments, Employee Backpay, total-debt-balance and total-debt-payments (blank inputs ignored); quarterly cells are read-only (balances = last month, payments = sum of entered months); no YTD or TTM rows. Sales Dashboard Debt Advisory includes Channel Revenue (net of partner share) (plan:consolidated-debt-pipeline:channel-revenue) under Fee Revenue, entered like the other revenue rows, with a calculated YTD row. Sales Dashboard includes Sales calls (plan:consolidated-debt-pipeline:sales-calls), a whole-number monthly count with read-only quarterly sums and no YTD or TTM companion. Financials and Sales Dashboard hold two separate plans: pass scenario = operating (default) or reach; the response returns scenario, and each tab reports has_scenarios and the scenario it shows. KPIs & Metrics, Headcount and Sales & BD ROI are a single plan and ignore scenario. Former Conservative figures are now Operating; Reach remains separate; derived rows (TTM sums, YTD sums, quarterly Cashflow from Ops, Debt Schedule totals) are calculated within the requested scenario only. YTD rows (key ytd-sum-<source row key>; Financials: revenue, gross margin, operating expenses, total expenses, net operating income, cashflow from ops in every section; Sales Dashboard: the Debt Advisory flow rows and FinServ New Clients) are read-only and never stored: editable false, derived true, with source_metric_key and calculation; each cell sums the entered months of the source row from January of that year through that month or through the last month of the quarter, and is null when none are entered. Brand Awareness (tab brand-awareness, metric keys plan:brand-awareness:<row-key>) is a single plan: each row has an editable cadence (monthly, quarterly, semiannual or annual) and a fixed rollup (sum, last-value or none). Its columns are monthly, quarterly (YYYY-Qn), semiannual (YYYY-Hn) and annual (YYYY) periods; only periods matching the cadence are editable, shorter periods and rows without a rollup have applicable false and value null (shown as a dash, never 0), and longer periods are calculated. Scores, rates and follower counts are never summed or averaged. 5th Line workspace only; unsaved browser drafts are not available.',
  inputSchema: { tab: z.string().max(80).optional().describe('Omit or all for every tab; financials, kpis (entity-metrics), headcount, sales-dashboard, sales-bd-roi, brand-awareness.'), year: z.number().int().refine(y => FINANCIAL_YEARS.includes(y), `Year must be one of ${FINANCIAL_YEARS.join(', ')}`).optional(), period_type: z.enum(PLAN_PERIOD_TYPES).default('both').describe('both returns monthly and quarterly, plus semiannual and annual on brand-awareness. semiannual and annual apply only to brand-awareness.'), scenario: z.enum(PLAN_SCENARIO_KEYS).default(DEFAULT_PLAN_SCENARIO).describe('Plan scenario for the Financials and Sales Dashboard tabs: operating (default) or reach. Other tabs ignore it.') },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ tab, year, period_type, scenario }, ctx) => {
    const authError = requireAuth(ctx); if (authError) return authError;
    try {
      const sb = supabaseForUser(ctx);
      await assertMasterPlanAccess(sb);
      const targets: PlanTarget[] = [];
      // Supabase caps each page; this is a bounded read, never a truncated 1,000-row response.
      for (let offset = 0; offset < 30000; offset += 500) {
        const query = sb.from('insights_metric_targets').select('metric_key,period_month,target_value,updated_at,scenario').eq('company_id', HEADCOUNT_COMPANY_ID).in('scenario', Array.from(new Set([DEFAULT_PLAN_SCENARIO, scenario]))).like('metric_key', 'plan:%').gte('period_month', String(year ?? 2026)).lt('period_month', `${year ? year + 1 : 2029}-01`).order('metric_key').order('period_month').order('scenario').range(offset, offset + 499);
        const { data, error } = await query;
        if (error) throw new Error(error.message);
        targets.push(...(data ?? []));
        if ((data?.length ?? 0) < 500) break;
        if (offset === 29500) throw new Error('Master Plan read exceeded its bounded page limit');
      }
      const { data: hc, error } = await sb.from('monthly_entity_headcount').select('realm_id,month,headcount').eq('company_id', HEADCOUNT_COMPANY_ID).gte('month', `${year ?? 2026}-01-01`).lt('month', `${year ? year + 1 : 2029}-01-01`);
      if (error) throw new Error(error.message);
      const cadences: Record<string, Cadence> = {};
      if (!tab || tab === 'all' || tab === BRAND_TAB) {
        const { data: settings, error: settingsError } = await sb.from('master_plan_row_settings').select('metric_key,cadence').eq('company_id', HEADCOUNT_COMPANY_ID);
        if (settingsError) throw new Error(settingsError.message);
        for (const s of settings ?? []) cadences[s.metric_key] = s.cadence as Cadence;
      }
      const result = buildMasterPlan(targets, (hc ?? []) as HeadcountRecord[], year, period_type, tab, scenario, cadences);
      return textResult(result, result);
    } catch (e) { return errorResult(e instanceof Error ? e.message : 'Master Plan read failed'); }
  },
});