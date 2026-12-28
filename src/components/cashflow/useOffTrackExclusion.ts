import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { EMPTY_OFF_TRACK_CONTEXT, excludeOffTrackFees, type OffTrackContext } from './offTrackExclusion';
import { fetchOffTrackContext } from './offTrackQuery';
import type { ScheduledCashFlow } from './scheduledCashFlows';

/** The page's entries with Off Track deals' upcoming fees left out. */
export function useOffTrackExclusion(
  companyId: string | undefined,
  items: ScheduledCashFlow[],
  cashInItems: ReadonlyArray<{ id: string; deal_id: string | null }>,
) {
  const [context, setContext] = useState<OffTrackContext>(EMPTY_OFF_TRACK_CONTEXT);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setContext(EMPTY_OFF_TRACK_CONTEXT);
    setError(null);
    if (!companyId) { setIsLoading(false); return; }
    setIsLoading(true);
    fetchOffTrackContext(supabase, companyId)
      .then((next) => { if (active) setContext(next); })
      .catch((err: Error) => { if (active) setError(err.message); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [companyId]);

  const todayISO = new Date().toISOString().split('T')[0];
  const result = useMemo(
    () => excludeOffTrackFees(items, context, cashInItems, todayISO),
    [items, context, cashInItems, todayISO],
  );
  return { ...result, error, isLoading };
}
