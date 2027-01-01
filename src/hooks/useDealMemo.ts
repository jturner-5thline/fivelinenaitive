import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from '@/hooks/use-toast';

export interface DealMemo {
  id: string;
  deal_id: string;
  narrative: string | null;
  highlights: string | null;
  hurdles: string | null;
  lender_notes: string | null;
  analyst_notes: string | null;
  other_notes: string | null;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  updated_by: string | null;
}

export type DealMemoUpdates = Partial<Omit<DealMemo, 'id' | 'deal_id' | 'created_at' | 'updated_at' | 'created_by' | 'updated_by'>>;

export function useDealMemo(dealId: string | undefined) {
  const { user } = useAuth();
  const [memo, setMemo] = useState<DealMemo | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  /** Goes up on every successful load, so the dialog knows to fill its boxes. */
  const [loadCount, setLoadCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const memoRef = useRef<DealMemo | null>(null);
  /** Nothing is written until we know what is already saved. */
  const loadedRef = useRef(false);
  const requestRef = useRef(0);

  const fetchMemo = useCallback(async () => {
    if (!dealId) return;

    const request = ++requestRef.current;
    loadedRef.current = false;
    setIsLoading(true);
    setLoadError(false);
    try {
      const { data, error } = await supabase
        .from('deal_memos')
        .select('*')
        .eq('deal_id', dealId)
        .maybeSingle();

      if (error) throw error;
      if (request !== requestRef.current) return;
      memoRef.current = data;
      loadedRef.current = true;
      setMemo(data);
      setLoadCount((count) => count + 1);
    } catch (error) {
      console.error('Error fetching memo:', error);
      if (request === requestRef.current) setLoadError(true);
    } finally {
      if (request === requestRef.current) setIsLoading(false);
    }
  }, [dealId]);

  useEffect(() => {
    fetchMemo();
  }, [fetchMemo]);

  /** Writes only the fields given. Returns the saved row, or null if nothing was saved. */
  const saveMemo = useCallback(async (updates: DealMemoUpdates, options?: { silent?: boolean }): Promise<DealMemo | null> => {
    if (!dealId || !user || !loadedRef.current) return null;

    setIsSaving(true);
    try {
      const existing = memoRef.current;
      const { data, error } = existing
        ? await supabase
            .from('deal_memos')
            .update({ ...updates, updated_by: user.id })
            .eq('id', existing.id)
            .select()
            .single()
        // Create new memo — use upsert to avoid duplicate insert errors
        : await supabase
            .from('deal_memos')
            .upsert({
              deal_id: dealId,
              ...updates,
              created_by: user.id,
              updated_by: user.id,
            }, { onConflict: 'deal_id' })
            .select()
            .single();

      if (error) throw error;
      memoRef.current = data as DealMemo;
      setMemo(data as DealMemo);

      if (!options?.silent) {
        toast({ title: 'Saved', description: 'Memo updated successfully' });
      }
      return data as DealMemo;
    } catch (error) {
      console.error('Error saving memo:', error);
      if (!options?.silent) {
        toast({
          title: 'Error',
          description: 'Failed to save memo',
          variant: 'destructive',
        });
      }
      return null;
    } finally {
      setIsSaving(false);
    }
  }, [dealId, user]);

  return {
    memo,
    isLoading,
    loadError,
    loadCount,
    isSaving,
    saveMemo,
    refetch: fetchMemo,
  };
}
