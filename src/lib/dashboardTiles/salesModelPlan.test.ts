import { describe, expect, it } from 'vitest';
import { mergeMasterPlanRows } from './salesModelPlan';

const keys = new Set(['dollars-funded', 'deals-signed']);
const master = (widget: string, period_month: string, target_value: number) =>
  ({ metric_key: `plan:consolidated-debt-pipeline:${widget}`, period_month, target_value });
const legacy = (widget: string, period_month: string, target_value: number) =>
  ({ metric_key: `plan:sales-dashboard-v2:${widget}`, period_month, target_value });
const sales = { preferMasterPlan: true };

describe('mergeMasterPlanRows for the Sales Dashboard', () => {
  it('uses the Master Plan value when both exist, including a saved zero', () => {
    const rows = [
      legacy('dollars-funded', '2027-01', 9), master('dollars-funded', '2027-01', 5),
      master('dollars-funded', '2027-02', 0), legacy('dollars-funded', '2027-02', 9),
    ];
    expect(mergeMasterPlanRows(rows, keys, sales)['dollars-funded']).toEqual({ '2027-01': 5, '2027-02': 0 });
  });

  it('never fills a month missing from a Master Plan year with the legacy value', () => {
    const rows = [master('dollars-funded', '2027-01', 5), legacy('dollars-funded', '2027-02', 9)];
    expect(mergeMasterPlanRows(rows, keys, sales)['dollars-funded']).toEqual({ '2027-01': 5 });
  });

  it('uses legacy rows for a metric and year with no Master Plan rows', () => {
    const rows = [
      master('dollars-funded', '2027-01', 5),
      legacy('dollars-funded', '2026-01', 7), // same metric, other year
      legacy('deals-signed', '2027-01', 3), // same year, other metric
    ];
    expect(mergeMasterPlanRows(rows, keys, sales)).toEqual({
      'dollars-funded': { '2027-01': 5, '2026-01': 7 },
      'deals-signed': { '2027-01': 3 },
    });
  });
});

describe('mergeMasterPlanRows for other callers', () => {
  it('still prefers the legacy row and still fills missing months from it', () => {
    const rows = [
      master('dollars-funded', '2027-01', 5), legacy('dollars-funded', '2027-01', 9),
      legacy('dollars-funded', '2027-02', 8), master('dollars-funded', '2027-03', 4),
    ];
    expect(mergeMasterPlanRows(rows, keys)['dollars-funded']).toEqual({ '2027-01': 9, '2027-02': 8, '2027-03': 4 });
  });
});
