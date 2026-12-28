import { supabase } from '@/integrations/supabase/client';
import { runLifecycleFollowUp, type LifecycleFollowUpParams } from './lifecycleFollowUpCore';

/** The app's side of the 5th Line lifecycle follow-up (see lifecycleFollowUpCore.ts). */
export async function applyLifecycleFollowUp(params: LifecycleFollowUpParams): Promise<void> {
  await runLifecycleFollowUp(supabase, params);
}
