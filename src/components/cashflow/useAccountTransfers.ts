import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import type { AccountTransfer, BankAccountRecord, TransferDraft } from './accountBreakdown';
import { fetchAccountTransfers, fetchBankAccounts } from './bankAccountsQuery';

const TABLE = 'scheduled_account_transfers';

const toRow = (t: TransferDraft) => ({
  from_account: t.from_account,
  to_account: t.to_account,
  amount: t.amount,
  frequency_type: t.frequency_type,
  frequency_config: (t.frequency_config || {}) as never,
  start_date: t.start_date,
  end_date: t.end_date,
  notes: t.notes,
});

/** Planned transfers between accounts. One transfer is one row. */
export function useAccountTransfers(companyId: string | undefined) {
  const [items, setItems] = useState<AccountTransfer[]>([]);
  const [error, setError] = useState<string | null>(null);

  const fetchItems = useCallback(async () => {
    if (!companyId) return;
    try {
      setItems(await fetchAccountTransfers(supabase, companyId));
      setError(null);
    } catch (err) {
      console.error('Error loading account transfers:', err);
      setError('Transfers could not be loaded.');
    }
  }, [companyId]);

  useEffect(() => { fetchItems(); }, [fetchItems]);

  /** Returns the saved record, or null when the save failed. */
  const add = useCallback(async (draft: TransferDraft, id?: string): Promise<AccountTransfer | null> => {
    if (!companyId) return null;
    const { data: userResp } = await supabase.auth.getUser();
    const { data, error: insertError } = await supabase
      .from(TABLE)
      .insert({ ...toRow(draft), ...(id ? { id } : {}), company_id: companyId, created_by: userResp?.user?.id ?? null })
      .select('id')
      .single();
    if (insertError || !data) {
      console.error('Error adding account transfer:', insertError);
      return null;
    }
    await fetchItems();
    return { ...draft, id: data.id, company_id: companyId };
  }, [companyId, fetchItems]);

  const update = useCallback(async (id: string, draft: TransferDraft): Promise<boolean> => {
    if (!companyId) return false;
    const { data, error: updateError } = await supabase
      .from(TABLE)
      .update(toRow(draft))
      .eq('id', id)
      .eq('company_id', companyId)
      .select('id');
    if (updateError || !data?.length) {
      console.error('Error updating account transfer:', updateError);
      return false;
    }
    await fetchItems();
    return true;
  }, [companyId, fetchItems]);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    if (!companyId) return false;
    const { data, error: deleteError } = await supabase
      .from(TABLE)
      .delete()
      .eq('id', id)
      .eq('company_id', companyId)
      .select('id');
    if (deleteError || !data?.length) {
      console.error('Error deleting account transfer:', deleteError);
      return false;
    }
    await fetchItems();
    return true;
  }, [companyId, fetchItems]);

  return { items, error, fetchItems, add, update, remove };
}

/** Balances already synced from QuickBooks. Read only; never triggers a sync. */
export function useBankAccounts(companyId: string | undefined) {
  const [accounts, setAccounts] = useState<BankAccountRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    if (!companyId) return;
    let active = true;
    setIsLoading(true);
    fetchBankAccounts(supabase, companyId)
      .then((data) => {
        if (!active) return;
        setAccounts(data);
        setError(null);
      })
      .catch((err) => {
        console.error('Error loading QuickBooks bank accounts:', err);
        if (active) setError('QuickBooks bank accounts could not be read.');
      })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, [companyId]);

  return { accounts, error, isLoading };
}
