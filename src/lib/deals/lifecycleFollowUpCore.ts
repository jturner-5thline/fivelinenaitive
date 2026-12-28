import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * 5th Line lifecycle follow-up automation. Client-agnostic: the app runs it
 * through lifecycleFollowUp.ts and the connector calls it after a status change.
 *
 * When a deal transitions to an "inactive" state we:
 *   1. Dismiss deal-scoped notifications (flex_info_notifications +
 *      current user's in-app notification_instances tied to this deal).
 *   2. Clear due dates on the deal's open tasks, except its follow-up task.
 *   3. Create (or re-date) one open "Follow Up on [DEAL NAME]" task, assigned
 *      to the deal owner, else the person making the change, due:
 *        - Archived / In Development pipeline: 60 days
 *        - On Hold status: 30 days
 *
 * Never throws for a failed task write: the status is already saved, so the
 * failure is logged and returned for the caller to show.
 *
 * Scoped strictly to the 5th Line company account.
 */

const FIFTH_LINE_COMPANY_ID = '44556c46-9127-4b12-b14e-d6fee784afcf';
const AUTO_DESCRIPTION = 'Auto-created follow-up after deal moved to';
const TASK_COLUMNS = 'id, title, description, due_date, assigned_to, company_id';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Trigger = 'archived' | 'in-development' | 'on-hold';

export interface LifecycleFollowUpParams {
  dealId: string;
  dealName: string;
  /** deals.deal_owner as stored: a person's name, a user id, a HubSpot number or blank. */
  dealOwner: string | null;
  currentUserId: string;
  companyId: string | null;
  previousStatus: string | null | undefined;
  nextStatus: string | null | undefined;
  previousPipelineId: string | null | undefined;
  nextPipelineId: string | null | undefined;
}

export interface FollowUpTask {
  id: string;
  title: string;
  description: string | null;
  due_date: string | null;
  assigned_to: string;
  company_id: string;
}

export type LifecycleFollowUp =
  | { action: 'created' | 'updated'; task: FollowUpTask; ownerMatched: boolean }
  | { action: 'failed'; error: string };

const normalizeName = (value: string) =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The one member of this company the owner text refers to (by user id, full
 * name or email), or null when it is blank, unknown or shared by several.
 */
export async function resolveDealOwnerUserId(
  supabase: SupabaseClient,
  owner: string | null | undefined,
  companyId: string,
): Promise<string | null> {
  const wanted = normalizeName(owner ?? '');
  if (!wanted) return null;
  const { data: members, error } = await supabase.from('company_members').select('user_id').eq('company_id', companyId);
  if (error) throw new Error(error.message);
  const ids = (members ?? []).map((m) => m.user_id as string);
  if (UUID.test(wanted)) return ids.find((id) => id.toLowerCase() === wanted) ?? null;
  const { data: profiles, error: profileError } = await supabase
    .from('profiles')
    .select('user_id, display_name, full_name, first_name, last_name, email')
    .in('user_id', ids);
  if (profileError) throw new Error(profileError.message);
  const matches = new Set(
    (profiles ?? [])
      .filter((p) =>
        [p.display_name, p.full_name, [p.first_name, p.last_name].filter(Boolean).join(' '), p.email]
          .some((name) => name && normalizeName(name) === wanted))
      .map((p) => p.user_id as string),
  );
  return matches.size === 1 ? [...matches][0] : null;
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

function failed(message: string): LifecycleFollowUp {
  console.error('[lifecycleFollowUp] follow-up task failed:', message);
  return { action: 'failed', error: message };
}

/** Returns null when this change calls for no follow-up. */
export async function runLifecycleFollowUp(supabase: SupabaseClient, params: LifecycleFollowUpParams): Promise<LifecycleFollowUp | null> {
  // Strict gate: 5th Line only.
  const companyId = params.companyId;
  if (companyId !== FIFTH_LINE_COMPANY_ID) return null;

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
  if (!trigger) return null;

  const offsetDays = trigger === 'on-hold' ? 30 : 60;
  const dueDate = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dealId = params.dealId;

  // 1) Dismiss deal-scoped notifications.
  try {
    const results = await Promise.all([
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
    ]);
    for (const { error } of results) if (error) console.error('[lifecycleFollowUp] notification clear failed', error.message);
  } catch (e) {
    console.error('[lifecycleFollowUp] notification clear failed', e);
  }

  try {
    const title = `Follow Up on ${params.dealName || 'Deal'}`;
    // Found before the due-date clear, so that step leaves the follow-up alone.
    const { data: open, error: lookupError } = await supabase
      .from('tasks')
      .select('id, title, description')
      .eq('deal_id', dealId)
      .is('archived_at', null)
      .not('status', 'in', '(completed,complete)')
      .order('created_at')
      .order('id');
    // Without the lookup a second follow-up could be created, so stop here.
    if (lookupError) return failed(lookupError.message);
    const existing = (open ?? []).find((task) =>
      normalizeName(task.title ?? '') === normalizeName(title) || (task.description ?? '').startsWith(AUTO_DESCRIPTION));

    // 2) Clear due dates on the deal's other open tasks.
    let clear = supabase.from('tasks').update({ due_date: null }).eq('deal_id', dealId).neq('status', 'completed');
    if (existing) clear = clear.neq('id', existing.id);
    const { error: clearError } = await clear;
    if (clearError) console.error('[lifecycleFollowUp] clear task due dates failed', clearError.message);

    // 3) Create the follow-up, or re-date the one already open.
    let ownerId: string | null = null;
    try {
      ownerId = await resolveDealOwnerUserId(supabase, params.dealOwner, companyId);
    } catch (e) {
      console.error('[lifecycleFollowUp] deal owner lookup failed', e);
    }
    const { data, error } = existing
      ? await supabase
        .from('tasks')
        // An unmatched owner leaves whoever already holds the task.
        .update({ due_date: dueDate, ...(ownerId ? { assigned_to: ownerId } : {}) })
        .eq('id', existing.id)
        .select(TASK_COLUMNS)
        .single()
      : await supabase
        .from('tasks')
        .insert({
          title,
          description: `${AUTO_DESCRIPTION} ${trigger === 'on-hold' ? 'On Hold' : trigger === 'archived' ? 'Archived' : 'In Development'}.`,
          assigned_to: ownerId ?? params.currentUserId,
          assigned_by: params.currentUserId,
          due_date: dueDate,
          status: 'not_started',
          deal_id: dealId,
          company_id: companyId,
        })
        .select(TASK_COLUMNS)
        .single();
    if (error || !data) return failed(error?.message ?? 'The task was not saved.');
    return { action: existing ? 'updated' : 'created', task: data as FollowUpTask, ownerMatched: !!ownerId };
  } catch (e) {
    return failed(e instanceof Error ? e.message : String(e));
  }
}
