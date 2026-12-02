import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAdminCompanyOverride } from '@/contexts/AdminCompanyOverrideContext';
import {
  DEFAULT_ENGAGEMENT_OPTIONS, resolveEngagementOptions, sanitizeEngagementOptions, slugifyEngagement,
  type EngagementOption,
} from '@/lib/deals/dealOptions';
import type { Json } from '@/integrations/supabase/types';
import { ENGAGEMENT_TYPE_CONFIG } from '@/types/deal';

export type { EngagementOption };
export { DEFAULT_ENGAGEMENT_OPTIONS, slugifyEngagement };

const QUERY_KEY = ['deal-engagement-options'];

const sanitize = sanitizeEngagementOptions;

async function resolveCompanyId(override: string | null): Promise<string | null> {
  if (override) return override;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: rows } = await supabase.from('company_members').select('company_id').eq('user_id', user.id).limit(1);
  const data = rows?.[0];
  return data?.company_id ?? null;
}

/** Per-workspace Engagement dropdown options (stored in company_settings.deal_info_layout.engagement_options). */
export function useDealEngagementOptions() {
  const override = useAdminCompanyOverride();
  const queryClient = useQueryClient();
  // Shared + cached across all hook instances (deal cards render many of these).
  const { data: resolvedCompanyId } = useQuery({
    queryKey: ['deal-engagement-company-id'],
    enabled: !override?.companyId,
    staleTime: 5 * 60_000,
    queryFn: () => resolveCompanyId(null),
  });
  const companyId = override?.companyId ?? resolvedCompanyId ?? null;

  const { data, isLoading } = useQuery({
    queryKey: [...QUERY_KEY, companyId],
    enabled: !!companyId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('company_settings').select('deal_info_layout').eq('company_id', companyId!).maybeSingle();
      if (error) throw error;
      return resolveEngagementOptions(data?.deal_info_layout);
    },
  });

  const options = data ?? DEFAULT_ENGAGEMENT_OPTIONS;

  const saveOptions = useCallback(async (next: EngagementOption[]) => {
    if (!companyId) throw new Error('No company resolved');
    const cleaned = sanitize(next);
    const { data: existing, error: readErr } = await supabase
      .from('company_settings').select('id, deal_info_layout').eq('company_id', companyId).maybeSingle();
    if (readErr) throw readErr;
    const prev = (existing?.deal_info_layout && typeof existing.deal_info_layout === 'object' && !Array.isArray(existing.deal_info_layout))
      ? existing.deal_info_layout as Record<string, unknown> : {};
    const layout = { ...prev, engagement_options: cleaned } as unknown as Json;
    if (existing) {
      const { data: updated, error } = await supabase.from('company_settings')
        .update({ deal_info_layout: layout }).eq('company_id', companyId).select('id');
      if (error) throw error;
      if (!updated || updated.length === 0) throw new Error('You do not have permission to change these options. Ask a workspace admin.');
    } else {
      const { error } = await supabase.from('company_settings').insert({ company_id: companyId, deal_info_layout: layout });
      if (error) throw error;
    }
    queryClient.setQueryData([...QUERY_KEY, companyId], cleaned);
    await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  }, [companyId, queryClient]);

  const labelFor = useCallback((value?: string | null) => {
    if (!value) return '';
    return options.find(o => o.id === value)?.label
      ?? (ENGAGEMENT_TYPE_CONFIG as Record<string, { label: string }>)[value]?.label
      ?? value.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }, [options]);

  return useMemo(() => ({ options, isLoading, companyId, saveOptions, labelFor }), [options, isLoading, companyId, saveOptions, labelFor]);
}
