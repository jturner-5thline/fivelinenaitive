/**
 * Read-only loads shared by the Cash Flow page and the connector. Takes the
 * caller's client so row-level security applies; nothing here writes or syncs.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AccountTransfer, BankAccountRecord } from './accountBreakdown';

/** Active QuickBooks bank accounts synced by members of this company. */
export async function fetchBankAccounts(client: SupabaseClient, companyId: string): Promise<BankAccountRecord[]> {
  const members = await client.from('company_members').select('user_id').eq('company_id', companyId);
  if (members.error) throw new Error(members.error.message);
  const userIds = (members.data ?? []).map((m: { user_id: string }) => m.user_id);
  if (!userIds.length) return [];
  const { data, error } = await client
    .from('quickbooks_accounts')
    .select('realm_id, qb_id, name, account_type, active, current_balance, synced_at')
    .eq('account_type', 'Bank')
    .eq('active', true)
    .in('user_id', userIds);
  if (error) throw new Error(error.message);
  return (data ?? []) as BankAccountRecord[];
}

export async function fetchAccountTransfers(client: SupabaseClient, companyId: string): Promise<AccountTransfer[]> {
  const { data, error } = await client
    .from('scheduled_account_transfers')
    .select('id, company_id, from_account, to_account, amount, frequency_type, frequency_config, start_date, end_date, notes')
    .eq('company_id', companyId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({ ...(row as AccountTransfer), amount: Number((row as AccountTransfer).amount) }));
}
