import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * 5th Line lifecycle follow-up automation. Client-agnostic: the app runs it
 * through lifecycleFollowUp.ts and the connector calls it after a status change.
 *
 * When a deal transitions to an "inactive" state we:
 *   1. Dismiss deal-scoped notifications (flex_info_notifications +
 *      current user's in-app notification_instances tied to this deal).
 *   2. Clear due dates on all open tasks for this deal.
 *   3. Create a new "Follow Up on [DEAL NAME]" task assigned to the deal
 *      manager (or deal_owner fallback) with a due date offset:
 *        - Archived / In Development pipeline: 60 days
 *        - On Hold status: 30 days
 *
 * Scoped strictly to the 5th Line company account.
 */

const FIFTH_LINE_COMPANY_ID = '44556c46-9127-4b12-b14e-d6fee784afcf';

type Trigger = 'archived' | 'in-development' | 'on-hold';

export interface LifecycleFollowUpParams {
  dealId: string;
  dealName: string;
  managerUserId: string | null;
  currentUserId: string;
  companyId: string | null;
  previousStatus: string | null | undefined;
  nextStatus: string | null | undefined;
  previousPipelineId: string | null | undefined;
  nextPipelineId: string | null | undefined;
}

async function isInDevelopmentPipeline(supabase: SupabaseClient, pipelineId: string | null | undefined): Promise<boolean> {
  if (!pipelineId) return false;
  const { data } = await supabase
    .from('deal_pipelines')
    .select('name')
    .eq('id', pipelineId)
    .maybeSingle();
  const name = ((data)?.name || '').toLowerCase();
  return name.includes('in development');
}

function detectTrigger(args: {
  previousStatus: string | null | undefined;
  nextStatus: string | null | undefined;
  wasInDev: boolean;
  isInDev: boolean;
}): Trigger | null {
  const { previousStatus, nextStatus, wasInDev, isInDev } = args;
  if (nextStatus === 'archived' && previousStatus !== 'archived') return 'archived';
  if (isInDev && !wasInDev) return 'in-development';
  if (nextStatus === 'on-hold' && previousStatus !== 'on-hold') return 'on-hold';
  return null;
}

export async function runLifecycleFollowUp(supabase: SupabaseClient, params: LifecycleFollowUpParams): Promise<void> {
  // Strict gate: 5th Line only.
  if (params.companyId !== FIFTH_LINE_COMPANY_ID) return;

  // Only re-resolve pipeline names when something actually changed to avoid
  // an extra round-trip on unrelated deal edits.
  const pipelineChanged =
    params.nextPipelineId !== undefined &&
    params.nextPipelineId !== params.previousPipelineId;

  const [wasInDev, isInDev] = await Promise.all([
    isInDevelopmentPipeline(supabase, params.previousPipelineId),
    pipelineChanged
      ? isInDevelopmentPipeline(supabase, params.nextPipelineId)
      : isInDevelopmentPipeline(supabase, params.previousPipelineId),
  ]);

  const trigger = detectTrigger({
    previousStatus: params.previousStatus,
    nextStatus: params.nextStatus,
    wasInDev,
    isInDev,
  });
  if (!trigger) return;

  const offsetDays = trigger === 'on-hold' ? 30 : 60;
  const dueDate = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString();
  const assignee = params.managerUserId || params.currentUserId;

  // 1) Dismiss deal-scoped notifications.
  const dealId = params.dealId;
  await Promise.all([
    supabase
      .from('flex_info_notifications')
      .update({ status: 'dismissed' })
      .eq('deal_id', dealId)
      .in('status', ['pending', 'read']),
    supabase
      .from('notification_instances')
      .update({ read_at: new Date().toISOString() })
      .eq('recipient_user_id', params.currentUserId)
      .is('read_at', null)
      .contains('context', { deal_id: dealId }),
  ]).catch((e) => console.error('[lifecycleFollowUp] notification clear failed', e));

  // 2) Clear due dates on all open tasks for this deal.
  try {
    await supabase
      .from('tasks')
      .update({ due_date: null })
      .eq('deal_id', dealId)
      .neq('status', 'completed');
  } catch (e) {
    console.error('[lifecycleFollowUp] clear task due dates failed', e);
  }

  // 3) Create the follow-up task (idempotent per trigger + due date).
  try {
    const title = `Follow Up on ${params.dealName || 'Deal'}`;
    const { data: existing } = await supabase
      .from('tasks')
      .select('id')
      .eq('deal_id', dealId)
      .eq('title', title)
      .neq('status', 'completed')
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabase
        .from('tasks')
        .update({ due_date: dueDate, assigned_to: assignee })
        .eq('id', (existing).id);
    } else {
      await supabase.from('tasks').insert({
        title,
        description: `Auto-created follow-up after deal moved to ${trigger === 'on-hold' ? 'On Hold' : trigger === 'archived' ? 'Archived' : 'In Development'}.`,
        assigned_to: assignee,
        assigned_by: params.currentUserId,
        due_date: dueDate,
        status: 'not_started',
        deal_id: dealId,
        company_id: params.companyId,
      });
    }
  } catch (e) {
    console.error('[lifecycleFollowUp] create follow-up task failed', e);
  }
}
