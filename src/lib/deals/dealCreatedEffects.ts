/**
 * Client-agnostic dispatchers for the integrations a new deal fans out to
 * (workflows, outgoing webhooks, HubSpot). The browser form fires them without
 * waiting; the MCP `create_deal` tool awaits the returned promises so it can
 * report each outcome. Must not import the browser Supabase client.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sb = SupabaseClient<any, any, any>;
type InvokeResult = { data?: unknown; error: unknown };

export type WebhookEventType = 'INSERT' | 'UPDATE' | 'DELETE';

export interface WorkflowDispatch {
  workflowId: string;
  name: string;
  result: Promise<InvokeResult>;
}

/**
 * Find active workflows for a trigger and invoke `execute-workflow` for each
 * match (stage triggers honour fromStage/toStage filters).
 */
export async function dispatchWorkflows(
  sb: Sb,
  triggerType: string,
  triggerData: Record<string, unknown>,
): Promise<WorkflowDispatch[]> {
  const { data: workflows, error } = await sb
    .from('workflows')
    .select('*')
    .eq('trigger_type', triggerType)
    .eq('is_active', true);

  if (error || !workflows || workflows.length === 0) return [];

  const runs: WorkflowDispatch[] = [];
  for (const workflow of workflows as Array<Record<string, unknown>>) {
    const config = (workflow.trigger_config ?? {}) as Record<string, unknown>;
    if (triggerType === 'deal_stage_change' || triggerType === 'lender_stage_change') {
      if (config.fromStage && config.fromStage !== triggerData.fromStage) continue;
      if (config.toStage && config.toStage !== triggerData.toStage) continue;
    }
    runs.push({
      workflowId: String(workflow.id),
      name: String(workflow.name ?? workflow.id),
      result: sb.functions.invoke('execute-workflow', {
        body: { workflowId: workflow.id, triggerType, triggerData, actions: workflow.actions },
      }),
    });
  }
  return runs;
}

/** Send a table change to the caller's configured outgoing webhooks. */
export function invokeWebhookSync(
  sb: Sb,
  userId: string,
  table: string,
  type: WebhookEventType,
  record: Record<string, unknown> | null,
  oldRecord: Record<string, unknown> | null = null,
): Promise<InvokeResult> {
  return sb.functions.invoke('webhook-sync', {
    body: { type, table, record, old_record: oldRecord, user_id: userId, timestamp: new Date().toISOString() },
  });
}

/** Forward-only HubSpot deal creation; the function records hubspot_sync_status on the deal. */
export function invokeHubSpotCreateDeal(sb: Sb, dealId: string): Promise<InvokeResult> {
  return sb.functions.invoke('hubspot-create-deal', { body: { deal_id: dealId } });
}
