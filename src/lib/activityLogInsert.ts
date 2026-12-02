import type { SupabaseClient } from '@supabase/supabase-js';

export interface UserActivityInput {
  event_type: string;
  event_data?: Record<string, unknown>;
  company_id?: string | null;
}

/**
 * Insert one row into public.user_activity_log for the given user, resolving
 * the workspace when not supplied. Client-agnostic (browser and MCP).
 */
export async function insertUserActivity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: SupabaseClient<any, any, any>,
  userId: string,
  input: UserActivityInput,
): Promise<{ error: unknown }> {
  let companyId = input.company_id ?? null;
  if (!companyId) {
    const { data: member } = await sb
      .from('company_members')
      .select('company_id')
      .eq('user_id', userId)
      .limit(1)
      .maybeSingle();
    companyId = (member as { company_id?: string } | null)?.company_id ?? null;
  }
  const { error } = await sb.from('user_activity_log').insert([
    {
      user_id: userId,
      company_id: companyId ?? undefined,
      event_type: input.event_type,
      event_data: input.event_data ?? {},
    },
  ]);
  return { error };
}
