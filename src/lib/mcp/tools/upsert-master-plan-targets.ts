import { defineTool } from '@lovable.dev/mcp-js';
import { z } from 'zod';
import { requireAuth, supabaseForUser, textResult, errorResult } from '../supabase';
import { PLAN_SCENARIO_KEYS, DEFAULT_PLAN_SCENARIO } from '@/lib/planScenario';
import { CADENCES } from '@/components/metrics/dashboards/plans/brandAwarenessPlan';
import { assertMasterPlanAccess, normalizeCadenceChanges, normalizeTargetUpdates, planPeriod } from '../masterPlan';

export default defineTool({
  name: 'upsert_master_plan_targets',
  title: 'Update Master Plan Financials and metric cells',
  description: 'Preview or save up to 500 Financials/KPI monthly or quarterly cells. Discover exact metric_key values with get_master_plan. Sales Dashboard Sales calls (plan:consolidated-debt-pipeline:sales-calls) accepts whole-number monthly entries only, separately per scenario; quarterly sums are read-only. Linked KPI rows update together as in the UI; null clears a cell. Percent values are percentage points (82 = 82%). Dry run defaults true; saving requires confirm=true after explicit approval. Persistent per-cell audit, atomic batch, 5th Line editors only. Cashflow from Ops is monthly only (its quarters are the sum of their months); Ending Cash Balance (every unit section) and Consolidated Adjusted Free Cash Balance (plan:financials:consolidated:adjusted-free-cash-balance) are monthly only (a quarter shows its last month). Sales Dashboard Channel Revenue (net of partner share) is plan:consolidated-debt-pipeline:channel-revenue. The firm-level OPEX & Partner Comp rows are monthly only. plan:financials:firm:opex-core, plan:financials:firm:opex-discretionary and plan:financials:firm:partner-comp are not scenario-specific: a write under any scenario updates the one shared value that every scenario shows, and the audit record notes the scenario it was written from. Debt Service (plan:financials:firm:debt-service) is by plan: a write sets the manual override for the requested scenario only (stored and audited as plan:financials:firm:debt-service-override), null removes the override so the calculated or previously saved value shows again, 0 is a valid override, and the previously saved shared value is never changed. Debt Schedule entry rows (plan:financials:debt-schedule:<row-key>) are monthly only and separate per scenario; payments and balances are zero or positive and are both entered. Calculated Debt Schedule rows (credit-cards-payments, employee-backpay-balance, employee-backpay-payments, total-debt-balance, total-debt-payments) are rejected. Scenarios: pass scenario = operating (default) or reach to write that plan; reach is accepted only for Financials and Sales Dashboard rows and is rejected for KPIs & Metrics (per-head TTM rows) and Sales & BD ROI. One call writes one scenario; the result and the audit record name it. Calculated rows (ttm-sum-* and ytd-sum-* keys) are rejected. Brand Awareness rows (plan:brand-awareness:<row-key>) are a single plan (scenario operating only). Periods are YYYY-MM, YYYY-Qn, YYYY-Hn or YYYY and a value is accepted only in a period matching the row\'s cadence (read it with get_master_plan); null clears any period. Percent rows are at most 100, Market Awareness Score allows 2 decimals, no negatives. To change a row\'s cadence pass cadence_changes [{metric_key, cadence}]; they apply before the values in the same atomic batch, are audited, and never delete or convert saved values. Does not rename rows or write derived Headcount.',
  inputSchema: { updates: z.array(z.object({ metric_key: z.string().max(160), period: planPeriod, value: z.number().finite().nullable() }).strict()).min(1).max(500).optional(), cadence_changes: z.array(z.object({ metric_key: z.string().max(160), cadence: z.enum(CADENCES) }).strict()).min(1).max(20).optional().describe('Brand Awareness rows only: monthly, quarterly, semiannual or annual.'), dry_run: z.boolean().default(true), confirm: z.boolean().default(false), change_reason: z.string().trim().min(1).max(1000).optional(), scenario: z.enum(PLAN_SCENARIO_KEYS).default(DEFAULT_PLAN_SCENARIO).describe('Plan scenario to write: operating (default) or reach. Reach only for Financials and Sales Dashboard rows.') },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  handler: async ({ updates = [], cadence_changes = [], dry_run, confirm, change_reason, scenario }, ctx) => {
    const authError = requireAuth(ctx); if (authError) return authError;
    if (!dry_run && !confirm) return errorResult('Explicit approval is required: set confirm=true to save');
    if (!updates.length && !cadence_changes.length) return errorResult('Provide updates, cadence_changes or both');
    try {
      const cadenceItems = normalizeCadenceChanges(cadence_changes.map(c => {
        if (!c.metric_key || !c.cadence) throw new Error('Cadence key and cadence are required');
        return { metric_key: c.metric_key, cadence: c.cadence };
      }), scenario);
      const normalized = normalizeTargetUpdates(updates.map(u => {
        if (!u.metric_key || !u.period || u.value === undefined) throw new Error('Cell key, period and value are required');
        return { metric_key: u.metric_key, period: u.period, value: u.value };
      }), scenario);
      const sb = supabaseForUser(ctx); await assertMasterPlanAccess(sb, true);
      const { data, error } = await sb.rpc('mcp_write_master_plan', { p_kind: 'targets', p_updates: [...cadenceItems, ...normalized], p_dry_run: dry_run, p_confirm: confirm, p_reason: change_reason ?? null, p_scenario: scenario });
      if (error) return errorResult(error.message);
      return textResult(data, { scenario, requested_cells: updates.length, expanded_cells: normalized.length, ...(cadenceItems.length ? { cadence_changes: cadenceItems.length } : {}) });
    } catch (e) { return errorResult(e instanceof Error ? e.message : 'Master Plan save failed'); }
  },
});