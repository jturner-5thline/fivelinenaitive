import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { useCompany } from '@/hooks/useCompany';
import { fetchLenderResponsiveness, lenderResponsivenessTiles } from '@/lib/dashboardTiles/lenderResponsiveness';

/** The two email-response tiles of the Lender Intelligence dashboard, for the selected period. */
export function LenderResponsivenessTiles({ from, to }: { from: string; to: string }) {
  const { company, isAdmin } = useCompany();
  const queryClient = useQueryClient();
  const companyId = company?.id ?? null;

  const { data, isLoading, error } = useQuery({
    queryKey: ['lender-responsiveness-period', companyId, from, to],
    enabled: !!companyId,
    queryFn: () => fetchLenderResponsiveness(supabase, companyId!, from, to),
  });

  const rebuild = useMutation({
    mutationFn: async () => {
      const { data: months, error: rpcError } = await supabase.rpc('rebuild_lender_responsiveness_monthly', { p_company_id: companyId! });
      if (rpcError) throw rpcError;
      return Number(months ?? 0);
    },
    onSuccess: (months) => {
      toast.success(`Rebuilt ${months} monthly figures from stored email events`);
      void queryClient.invalidateQueries({ queryKey: ['lender-responsiveness-period', companyId] });
    },
    onError: (e: Error) => toast.error(`Rebuild failed: ${e.message}`),
  });

  if (error) {
    return (
      <div className="rounded-md border border-red-500/30 bg-red-950/40 p-3 text-[12px] text-red-300">
        Failed to load lender response figures: {(error as Error).message}
      </div>
    );
  }

  const tiles = data ? lenderResponsivenessTiles(data) : null;

  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(tiles ?? [null, null]).map((tile, i) => (
          <div
            key={tile?.tile_key ?? i}
            data-testid={tile ? `tile-${tile.tile_key}` : undefined}
            className="rounded-md border p-4 flex flex-col gap-1.5"
            style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500 font-medium">
                {tile?.tile_label ?? (i === 0 ? 'Avg. Lender Response Time' : 'Lender Reply Rate')}
              </div>
              {tile?.includes_backfilled && (
                <span className="text-[10px] text-amber-400/90">includes back-filled data</span>
              )}
            </div>
            <div className="text-[34px] leading-none font-semibold font-mono tabular-nums tracking-tight" style={{ color: '#7EB8F7' }}>
              {isLoading || !tile ? (
                <span className="inline-block h-9 w-16 rounded animate-pulse" style={{ background: 'hsl(var(--border) / 0.5)' }} />
              ) : tile.value === null ? '-' : `${tile.value}${tile.unit === 'hours' ? 'h' : '%'}`}
            </div>
            {tile && <div className="text-[11px] leading-snug text-slate-300">{tile.subtitle}</div>}
            {tile && <div className="text-[11px] leading-snug text-slate-400">{tile.definition}</div>}
          </div>
        ))}
      </div>
      {isAdmin && companyId && (
        <div className="flex justify-end">
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-[11px] gap-1.5 text-slate-400"
            disabled={rebuild.isPending}
            onClick={() => rebuild.mutate()}
            title="Recalculate the monthly response figures from the stored email events"
          >
            <RefreshCw className={`h-3 w-3 ${rebuild.isPending ? 'animate-spin' : ''}`} /> Rebuild from events
          </Button>
        </div>
      )}
    </div>
  );
}
