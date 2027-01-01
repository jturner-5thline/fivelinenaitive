import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { mergeMasterPlanRows } from '@/lib/dashboardTiles/salesModelPlan';
import { DEFAULT_PLAN_SCENARIO, readAllPlanRows, type PlanScenario } from '@/lib/planScenario';

/**
 * Master Plan monthly values, keyed as `${YYYY}-${MM}` (month is 1-12,
 * zero-padded to match the storage format used by the Master Plan writer).
 *
 * Merges targets from both `plan:sales-dashboard-v2:*` (legacy) and
 * `plan:consolidated-debt-pipeline:*` (what the Master Plan popup saves).
 * Legacy wins by default; `preferMasterPlan` reverses that per metric and year
 * (see `mergeMasterPlanRows`).
 */
type Row = { metric_key: string; period_month: string | null; target_value: number };

export function useMasterPlanMonthly(
  widgetKeys: string[],
  scenario: PlanScenario = DEFAULT_PLAN_SCENARIO,
  { preferMasterPlan = false }: { preferMasterPlan?: boolean } = {},
): {
  isLoaded: boolean;
  values: Record<string, Record<string, number>>; // widgetKey -> YYYY-MM -> value
} {
  const { company } = useCompany();
  const keySet = useMemo(() => new Set(widgetKeys), [widgetKeys]);

  const { data, isSuccess } = useQuery({
    queryKey: ['master-plan-monthly', company?.id ?? null, scenario, ...[...widgetKeys].sort()],
    queryFn: async () => {
      // Paged: the two namespaces together hold more rows than one response returns.
      return readAllPlanRows<Row>((from, to) => {
        let query = supabase
          .from('insights_metric_targets' as any)
          .select('metric_key, period_month, target_value')
          .eq('scenario', scenario)
          .or(
            'metric_key.like.plan:sales-dashboard-v2:%,metric_key.like.plan:consolidated-debt-pipeline:%',
          );
        query = company?.id ? query.eq('company_id', company.id) : query.is('company_id', null);
        return query.order('id').range(from, to);
      });
    },
    staleTime: 30_000,
  });

  // Applied after the fetch: the cached rows are the same for every caller.
  const values = useMemo(
    () => mergeMasterPlanRows(data ?? [], keySet, { preferMasterPlan }),
    [data, keySet, preferMasterPlan],
  );

  return { isLoaded: isSuccess, values };
}
