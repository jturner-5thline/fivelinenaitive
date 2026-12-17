import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Input } from '@/components/ui/input';

/** Popover that searches the workspace's deals by name and returns the picked one. */
export function DealSearchPicker({ trigger, onPick, initialQuery = '' }: { trigger: ReactNode; onPick: (deal: { id: string; name: string }) => void; initialQuery?: string }) {
  const { company } = useCompany();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(initialQuery);
  const term = q.trim();
  const { data: hits = [], isFetching, isError } = useQuery({
    queryKey: ['deal_search_picker', company?.id, term],
    enabled: open && !!company?.id && term.length >= 2,
    queryFn: async () => {
      const { data, error } = await supabase.from('deals').select('id, company, sourced_via')
        .eq('company_id', company!.id).ilike('company', `%${term.replace(/[%_]/g, '\\$&')}%`).order('company').limit(20);
      if (error) throw error;
      return (data ?? []) as Array<{ id: string; company: string | null; sourced_via: string | null }>;
    },
  });
  return (
    <Popover open={open} onOpenChange={o => { setOpen(o); if (o) setQ(initialQuery); }}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2 p-2">
        <Input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search deals by name…" aria-label="Search deals" className="h-8 text-xs" />
        <div className="max-h-56 space-y-0.5 overflow-y-auto" role="listbox" aria-label="Matching deals">
          {hits.map(h => (
            <button key={h.id} type="button" role="option" aria-selected={false}
              onClick={() => { onPick({ id: h.id, name: h.company ?? 'Unnamed deal' }); setOpen(false); }}
              className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-white/[0.06]">
              <span className="truncate">{h.company ?? 'Unnamed deal'}</span>
              {h.sourced_via && <span className="shrink-0 text-[10px] text-muted-foreground">{h.sourced_via}</span>}
            </button>
          ))}
          {term.length < 2 && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Type at least 2 letters.</p>}
          {term.length >= 2 && isFetching && hits.length === 0 && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Searching…</p>}
          {term.length >= 2 && !isFetching && !isError && hits.length === 0 && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">No deals match.</p>}
          {isError && <p className="px-2 py-1.5 text-[11px] text-amber-400">Could not search deals.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
