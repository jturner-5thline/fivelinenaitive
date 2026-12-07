import type { SupabaseClient } from "@supabase/supabase-js";
import { getAsanaSyncContext, syncTaskToAsana } from "../asana/taskSyncCore";

export interface ConnectorAsanaResult {
  status: "synced" | "skipped" | "failed";
  asana_task_gid: string | null;
  detail: string | null;
}

interface CreatedTask {
  id: string;
  title: string;
  description?: string | null;
  due_date?: string | null;
  assigned_to?: string | null;
  company_id: string;
}

function backendUrl(): string | null {
  const runtime = globalThis as typeof globalThis & { Deno?: { env?: { get?: (key: string) => string | undefined } }; process?: { env?: Record<string, string | undefined> } };
  const env = (key: string) => runtime.Deno?.env?.get?.(key) ?? runtime.process?.env?.[key];
  return env("SUPABASE_URL") ?? env("VITE_SUPABASE_URL") ?? null;
}

/**
 * Send a task the connector just created to Asana, with the same steps and
 * settings the app uses. Never throws: the task is already saved, so a failed
 * or skipped send is reported next to it instead of failing the tool.
 */
export async function sendCreatedTaskToAsana(sb: SupabaseClient, task: CreatedTask, userId: string): Promise<ConnectorAsanaResult> {
  try {
    const ctx = await getAsanaSyncContext(sb, task.company_id);
    if (!ctx) {
      await sb.from("tasks").update({ asana_sync_status: "disabled" }).eq("id", task.id);
      return { status: "skipped", asana_task_gid: null, detail: "Asana is not connected for this workspace, or sending new tasks to Asana is turned off." };
    }
    let assigneeEmail: string | null = null;
    if (task.assigned_to) {
      const { data: profile } = await sb.from("profiles").select("email").eq("user_id", task.assigned_to).maybeSingle();
      assigneeEmail = (profile?.email as string | undefined) ?? null;
    }
    const gid = await syncTaskToAsana(
      sb,
      ctx,
      { id: task.id, title: task.title, description: task.description ?? null, due_date: task.due_date ?? null, assignee_email: assigneeEmail },
      { supabaseUrl: backendUrl(), awaitWebhooks: true, userId },
    );
    if (gid) return { status: "synced", asana_task_gid: gid, detail: null };
    const { data: row } = await sb.from("tasks").select("asana_sync_error").eq("id", task.id).maybeSingle();
    return { status: "failed", asana_task_gid: null, detail: (row?.asana_sync_error as string | undefined) ?? "Asana did not accept the task." };
  } catch (e) {
    return { status: "failed", asana_task_gid: null, detail: e instanceof Error ? e.message : String(e) };
  }
}
