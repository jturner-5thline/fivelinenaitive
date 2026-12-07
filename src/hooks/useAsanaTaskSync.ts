import { supabase } from '@/integrations/supabase/client';
import * as core from '@/lib/asana/taskSyncCore';

/**
 * Browser entry points for Asana task sync. The steps live in
 * src/lib/asana/taskSyncCore.ts so the connector runs exactly the same ones.
 */
type SyncTask = Parameters<typeof core.syncTaskToAsana>[2];
type TaskUpdates = Parameters<typeof core.updateTaskInAsana>[3];

export function getAsanaSyncContext(companyId: string | null) {
  return core.getAsanaSyncContext(supabase, companyId);
}

export function syncTaskToAsana(ctx: core.AsanaSyncContext, task: SyncTask) {
  return core.syncTaskToAsana(supabase, ctx, task, {
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string | undefined,
  });
}

export function updateTaskInAsana(ctx: core.AsanaSyncContext, asanaTaskGid: string, updates: TaskUpdates) {
  return core.updateTaskInAsana(supabase, ctx, asanaTaskGid, updates);
}
