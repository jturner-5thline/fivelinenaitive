import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';

export type ChannelPartnerSignal = {
  partner_id: string;
  next_check_in: string | null;
  open_task_count: number;
  last_contact_at: string | null;
  last_contact_source: string | null;
};

/** Next check-in and last contact for every channel partner in the workspace, keyed by partner id. */
export function useChannelPartnerSignals() {
  const { company } = useCompany();
  return useQuery({
    queryKey: ['channel_partner_signals', company?.id],
    enabled: !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('channel_partner_signals', {});
      if (error) throw error;
      return new Map(((data ?? []) as ChannelPartnerSignal[]).map(r => [r.partner_id, r]));
    },
  });
}
