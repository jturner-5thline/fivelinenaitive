import { supabase } from '@/integrations/supabase/client';
import {
  applyDefaultChecklistToOutstandingItemsWith,
  getChecklistPreviewWith,
  type ApplyChecklistResult,
  type ChecklistPhase,
  type ChecklistPreview,
} from '@/lib/deals/dealCreationDefaults';

export { PHASE_LABELS } from '@/lib/deals/dealCreationDefaults';
export type { ApplyChecklistResult, ChecklistPhase, ChecklistPreview, ChecklistSource } from '@/lib/deals/dealCreationDefaults';

/**
 * Browser-client bindings for the shared checklist logic in
 * `@/lib/deals/dealCreationDefaults` (also used by the MCP create_deal tool).
 */
export function getChecklistPreview(
  companyId: string,
  dealTypes: string[],
  phase: ChecklistPhase = 1,
): Promise<ChecklistPreview> {
  return getChecklistPreviewWith(supabase, companyId, dealTypes, phase);
}

export function applyDefaultChecklistToOutstandingItems(
  dealId: string,
  dealTypes: string[],
  companyId: string,
  userId: string,
  phase: ChecklistPhase = 1,
): Promise<ApplyChecklistResult> {
  return applyDefaultChecklistToOutstandingItemsWith(supabase, dealId, dealTypes, companyId, userId, phase);
}
