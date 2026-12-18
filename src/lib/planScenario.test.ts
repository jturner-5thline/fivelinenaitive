import { describe, expect, it } from 'vitest';
import { planSaveErrorMessage, readAllPlanRows, blankUnsetPlanMonths, isScenarioMetricKey, parsePlanScenario, scenarioForMetricKey } from './planScenario';

describe('plan scenarios', () => {
  it('defaults to Operating for missing or unknown values', () => {
    expect(parsePlanScenario(null)).toBe('operating');
    expect(parsePlanScenario('aggressive')).toBe('operating');
    expect(parsePlanScenario('conservative')).toBe('operating');
    expect(parsePlanScenario('reach')).toBe('reach');
  });
  it('applies only to Financials base rows and Sales Dashboard rows', () => {
    expect(isScenarioMetricKey('plan:financials:debt:revenue')).toBe(true);
    expect(isScenarioMetricKey('plan:financials:consolidated:cashflow-from-ops')).toBe(true);
    expect(isScenarioMetricKey('plan:consolidated-debt-pipeline:deals-signed')).toBe(true);
    expect(isScenarioMetricKey('plan:finserv-financial-metrics:total-mrr')).toBe(true);
    // KPIs & Metrics, Sales & BD ROI, the hidden old sales tab and non-plan targets stay single-plan.
    expect(isScenarioMetricKey('plan:financials:consolidated:ttm-revenue-per-head')).toBe(false);
    expect(isScenarioMetricKey('plan:financials:consolidated:ttm-avg-headcount')).toBe(false);
    expect(isScenarioMetricKey('plan:sales-bd-roi:anything')).toBe(false);
    expect(isScenarioMetricKey('plan:sales-dashboard-v2:deals-signed')).toBe(false);
    expect(isScenarioMetricKey('revenue')).toBe(false);
    expect(scenarioForMetricKey('plan:sales-bd-roi:anything', 'operating')).toBe('operating');
    expect(scenarioForMetricKey('plan:financials:tech:revenue', 'operating')).toBe('operating');
  });
  it('Reach compares against blank, Operating is untouched', () => {
    const saved = { 'deals-signed': { '2027-01': 3 } };
    expect(blankUnsetPlanMonths(saved, 'operating', ['deals-signed', 'dollars-signed'], [2027])).toBe(saved);
    const op = blankUnsetPlanMonths(saved, 'reach', ['deals-signed', 'dollars-signed'], [2027]);
    expect(op['deals-signed']['2027-01']).toBe(3);
    expect(op['deals-signed']['2027-02']).toBe(0);
    expect(op['dollars-signed']['2027-12']).toBe(0);
  });
  it('reads every page of plan rows instead of stopping at the first 1,000', async () => {
    const all = Array.from({ length: 1079 }, (_, i) => i);
    const calls: number[][] = [];
    const rows = await readAllPlanRows<number>(async (from, to) => { calls.push([from, to]); return { data: all.slice(from, to + 1), error: null }; });
    expect(rows).toHaveLength(1079);
    expect(calls).toEqual([[0, 999], [1000, 1999], [1079, 2078]]);
    await expect(readAllPlanRows(async () => ({ data: null, error: { message: 'denied' } }))).rejects.toMatchObject({ message: 'denied' });
  });
  it('explains the pre-publish lock in plain words and leaves other errors alone', () => {
    expect(planSaveErrorMessage({ message: 'new row for relation "insights_metric_targets" violates check constraint "insights_metric_targets_scenarios_open_after_publish"' })).toContain('once this version of the app is published');
    expect(planSaveErrorMessage({ message: 'permission denied' })).toBe('permission denied');
  });
});
