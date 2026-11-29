import type { SupabaseClient } from '@supabase/supabase-js';

/** Save activation is checked against the deployed, data-preserving guard revision. */
export async function assertInsightsSave(
  sb: SupabaseClient,
  args: { mode: string; confirm: boolean; expected_before?: unknown; revert_change_id?: string },
) {
  if (args.mode !== 'save') return;
  if (!args.confirm) throw new Error('Explicit confirmation required to save');
  if (args.expected_before === undefined && !args.revert_change_id) {
    throw new Error('Provide expected_before from the preview (null if absent)');
  }
  const { data, error } = await sb.rpc('insights_mcp_guard_revision');
  if (error || data !== '2026-11-29-provider-read-only-v1') {
    throw new Error('Save activation is pending the backup-confirmed server safeguard deployment; no data was saved');
  }
}