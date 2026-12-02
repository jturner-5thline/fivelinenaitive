import { supabase } from '@/integrations/supabase/client';
import {
  autoPopulateOutstandingItemsWith,
  isActivePipelineWith,
  type AutoPopulateResult,
} from '@/lib/deals/dealCreationDefaults';

export { isFinalCreditItemsStage, isNdaNeedsListSentStage } from '@/lib/deals/dealCreationDefaults';
export type { AutoPopulateResult } from '@/lib/deals/dealCreationDefaults';

/**
 * Automatically creates Outstanding Items for a deal from the matched
 * Deal-Type Checklist Defaults for the specified round (browser client).
 * Shared logic lives in `@/lib/deals/dealCreationDefaults`.
 */
export function autoPopulateOutstandingItems(
  dealId: string,
  dealTypes: string[],
  companyId: string,
  userId: string,
  roundName: string = 'initial items',
): Promise<AutoPopulateResult> {
  return autoPopulateOutstandingItemsWith(supabase, dealId, dealTypes, companyId, userId, roundName);
}

/** Check if the given pipeline_id is the Active (default) pipeline for a company. */
export function isActivePipeline(pipelineId: string | null | undefined, companyId: string): Promise<boolean> {
  return isActivePipelineWith(supabase, pipelineId, companyId);
}
