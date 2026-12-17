import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useCompany } from '@/hooks/useCompany';
import { fetchReferralPartnerReport, type ReportMonths } from '@/lib/dashboardTiles/referralPartnerReport';

export const REFERRAL_PARTNER_REPORT_KEY = 'referral_partner_report';

/** Referrals & Partners numbers for the signed-in user's workspace (read-only, computed in the backend). */
export function useReferralPartnerReport(months: ReportMonths) {
  const { company } = useCompany();
  const { user } = useAuth();
  return useQuery({
    queryKey: [REFERRAL_PARTNER_REPORT_KEY, company?.id, months],
    enabled: !!company?.id,
    staleTime: 60_000,
    queryFn: () => fetchReferralPartnerReport(supabase, company!.id, months, user?.id ?? null),
  });
}
