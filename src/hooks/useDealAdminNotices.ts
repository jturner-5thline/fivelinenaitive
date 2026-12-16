import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';

/** In-app notices written by the Deal Admin daily nudge and escalation job. */
export const DEAL_ADMIN_NOTICE_KEYS = ['admin_agent.manager_nudge', 'admin_agent.admin_escalation'] as const;

export interface DealAdminNotice {
  id: string;
  trigger_key: string;
  title: string | null;
  body: string | null;
  read_at: string | null;
  created_at: string;
}

/** Number of unread reminders, for the header "Today" badge. */
export function countUnreadDealAdminNotices(notices: ReadonlyArray<Pick<DealAdminNotice, 'read_at'>>): number {
  return notices.filter((n) => !n.read_at).length;
}

export function useDealAdminNotices(limit = 10) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['deal-admin-notices', user?.id, limit],
    enabled: !!user?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<DealAdminNotice[]> => {
      const { data, error } = await supabase
        .from('notification_instances')
        .select('id, trigger_key, title, body, read_at, created_at')
        .eq('recipient_user_id', user!.id)
        .eq('channel_type', 'in_app')
        .eq('status', 'sent')
        .in('trigger_key', [...DEAL_ADMIN_NOTICE_KEYS])
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as unknown as DealAdminNotice[];
    },
  });
}

export function useMarkDealAdminNoticesRead() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (!user?.id || ids.length === 0) return;
      const { error } = await supabase
        .from('notification_instances')
        .update({ read_at: new Date().toISOString() } as never)
        .in('id', ids)
        .eq('recipient_user_id', user.id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['deal-admin-notices'] }),
  });
}

/** IDs of approval cards that have been shown to account admins. */
export function useEscalatedApprovalIds() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['deal-admin-escalated-approvals', user?.id],
    enabled: !!user?.id,
    staleTime: 60_000,
    queryFn: async (): Promise<Set<string>> => {
      const ids = new Set<string>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase
          .from('deal_admin_escalations')
          .select('id, item_id')
          .eq('item_type', 'approval')
          .order('id')
          .range(from, from + 999);
        if (error) throw error;
        for (const row of data ?? []) ids.add(row.item_id);
        if (!data || data.length < 1000) return ids;
      }
    },
  });
}
