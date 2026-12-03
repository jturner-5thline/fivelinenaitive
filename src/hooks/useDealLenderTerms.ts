import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { TERM_COLUMNS, type LenderTerms, type TermColumn } from '@/lib/deals/termSheet';

export type DealLenderTermsRow = LenderTerms & { id: string };

const SELECT = ['id', ...TERM_COLUMNS, 'terms_updated_at'].join(', ');
const termsKey = (dealId: string | null | undefined) => ['deal-lender-terms', dealId];

/** Term-sheet fields for every funding source on a deal, keyed by deal_lenders id. */
export function useDealLenderTerms(dealId: string | null | undefined) {
  return useQuery({
    queryKey: termsKey(dealId),
    enabled: !!dealId,
    staleTime: 30_000,
    queryFn: async (): Promise<Record<string, DealLenderTermsRow>> => {
      const { data, error } = await supabase.from('deal_lenders').select(SELECT).eq('deal_id', dealId!);
      if (error) throw error;
      const byId: Record<string, DealLenderTermsRow> = {};
      for (const row of (data ?? []) as unknown as DealLenderTermsRow[]) byId[row.id] = row;
      return byId;
    },
  });
}

/** Saves one or more term fields on a single funding source row; other fields are untouched. */
export function useUpdateDealLenderTerms(dealId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ dealLenderId, changes }: { dealLenderId: string; changes: Partial<Pick<LenderTerms, TermColumn>> }) => {
      const { data, error } = await supabase
        .from('deal_lenders')
        .update(changes)
        .eq('id', dealLenderId)
        .select(SELECT)
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("You don't have permission to edit this funding source.");
      return data as unknown as DealLenderTermsRow;
    },
    onSuccess: (row) => {
      qc.setQueryData<Record<string, DealLenderTermsRow>>(termsKey(dealId), (prev) => ({ ...(prev ?? {}), [row.id]: row }));
    },
  });
}
