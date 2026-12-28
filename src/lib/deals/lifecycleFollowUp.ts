import { supabase } from '@/integrations/supabase/client';
import { syncTaskAfterCreate } from '@/lib/asana/syncTaskAfterCreate';
import { runLifecycleFollowUp, type LifecycleFollowUp, type LifecycleFollowUpParams } from './lifecycleFollowUpCore';

/** The app's side of the 5th Line lifecycle follow-up (see lifecycleFollowUpCore.ts). */
export async function applyLifecycleFollowUp(params: LifecycleFollowUpParams): Promise<LifecycleFollowUp | null> {
  const outcome = await runLifecycleFollowUp(supabase, params);
  // A new follow-up goes to Asana like any other task made in the app.
  if (outcome?.action === 'created') {
    const { task } = outcome;
    await syncTaskAfterCreate({
      taskId: task.id,
      title: task.title,
      description: task.description,
      dueDate: task.due_date,
      assignedTo: task.assigned_to,
      companyId: task.company_id,
    });
  }
  return outcome;
}
