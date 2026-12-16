/**
 * Resolves the Master Plan target for a FinServ live KPI over a report period.
 * Reads `insights_metric_targets` rows keyed `plan:finserv-financial-metrics:{widget}`.
 * Dollar metrics sum the months in the period; ratio/average metrics average them.
 */
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import type { LiveMetricPeriod } from './useInsightsLiveMetricValue';

export { FINSERV_SOURCE_TO_PLAN } from '@/lib/reportPlanMapping';
import { FINSERV_SOURCE_TO_PLAN } from '@/lib/reportPlanMapping';

/** Lower-is-better metrics (beating plan means coming in under it). */
export const FINSERV_LOWER_IS_BETTER = new Set(['finserv-total-opex']);

function monthsInPeriod(p: LiveMetricPeriod): string[] {
  const [sy, sm] = p.start.split('-').map(Number);
  const [ey, em] = p.end.split('-').map(Number);
  const out: string[] = [];
  let y = sy, m = sm;
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

export function useFinServPlanTarget(metricSourceId: string | null | undefined, period: LiveMetricPeriod | null) {
  const { company } = useCompany();
  const map = metricSourceId ? FINSERV_SOURCE_TO_PLAN[metricSourceId] : undefined;
  const months = period ? monthsInPeriod(period) : [];
  const q = useQuery({
    queryKey: ['finserv-plan-target', 'v2', company?.id ?? null, map?.widget ?? null, months.join(',')],
    enabled: !!map && months.length > 0,
    staleTime: 30_000,
    queryFn: async (): Promise<number | null> => {
      const dashes = map!.dashboards ?? ['finserv-financial-metrics'];
      const keys = dashes.map((d) => `plan:${d}:${map!.widget}`);
      let query = supabase
        .from('insights_metric_targets' as any)
        .select('metric_key, period_month, target_value')
        .in('metric_key', keys)
        .eq('scenario', 'conservative')
        .in('period_month', months);
      query = company?.id ? query.eq('company_id', company.id) : query.is('company_id', null);
      const { data, error } = await query;
      if (error) throw error;
      // Per month, take the first dashboard (in priority order) that has a value.
      const byMonth = new Map<string, number>();
      for (const k of keys) {
        for (const r of (data ?? []) as any[]) {
          if (r.metric_key !== k || byMonth.has(r.period_month)) continue;
          const n = Number(r.target_value);
          if (r.target_value != null && Number.isFinite(n)) byMonth.set(r.period_month, n);
        }
      }
      const vals = Array.from(byMonth.values());
      if (!vals.length) return null;
      const sum = vals.reduce((a, b) => a + b, 0);
      return map!.agg === 'sum' ? sum : sum / vals.length;
    },
  });
  return { planTarget: q.data ?? null, mapped: !!map };
}
