import { supabase } from '@/integrations/supabase/client';
import { seedDemoDealFundingSourcesWith } from '@/lib/deals/demoDealFundingSources';

/**
 * Demo Access tenant only: seed a realistic funding-source roster on a new
 * deal (browser client). Shared logic lives in `@/lib/deals/demoDealFundingSources`.
 */
export function seedDemoDealFundingSources(
  dealId: string,
  userId: string,
  companyId: string | null | undefined,
): Promise<void> {
  return seedDemoDealFundingSourcesWith(supabase, dealId, userId, companyId);
}
