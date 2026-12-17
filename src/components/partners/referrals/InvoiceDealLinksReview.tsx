import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Search, Sparkles } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { liquidGlassCard, liquidGlassSectionTitle } from '@/components/metrics/liquidGlass';
import { formatUSDFromDollars } from '@/lib/formatters/currency';
import { QBO_ENTITIES } from '@/config/qboEntities';
import { REFERRAL_PARTNER_REPORT_KEY } from '@/hooks/useReferralPartnerReport';
import { cn } from '@/lib/utils';
import { DealSearchPicker } from './DealSearchPicker';

type LinkStatus = 'suggested' | 'unmatched' | 'confirmed' | 'rejected';
const STATUSES: Array<{ key: LinkStatus; label: string }> = [
  { key: 'suggested', label: 'Suggested' },
  { key: 'unmatched', label: 'Unmatched' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'rejected', label: 'Not a deal' },
];
const PAGE = 50;
const entityLabel = new Map(QBO_ENTITIES.map(e => [e.realmId, e.label]));

interface InvoiceRow {
  realm_id: string; qb_invoice_id: string; doc_number: string | null; customer_name: string | null; customer_company: string | null;
  txn_date: string | null; total_amt: number | null; link_status: LinkStatus; deal_id: string | null; deal_name: string | null;
  match_reason: string | null; confirmed_at: string | null;
}
interface ListResult { counts: Partial<Record<LinkStatus, { invoices: number; amount: number }>>; total_count: number; rows: InvoiceRow[] }

/** Review screen for invoice → deal links: Confirm, Pick another deal, Not a deal. QuickBooks itself is never changed. */
export function InvoiceDealLinksReview() {
  const { company } = useCompany();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const statusParam = params.get('il_status') as LinkStatus | null;
  const status: LinkStatus = STATUSES.some(s => s.key === statusParam) ? statusParam! : 'suggested';
  const search = params.get('il_q') ?? '';
  const page = Math.max(0, Number(params.get('il_page')) || 0);
  const setMany = (changes: Record<string, string | null>) => setParams(prev => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(changes)) { if (v === null) next.delete(k); else next.set(k, v); }
    return next;
  }, { replace: true });
  const [draft, setDraft] = useState(search);

  const queryKey = ['invoice_deal_links', company?.id, status, search, page];
  const { data, isLoading, isError, error } = useQuery({
    queryKey,
    enabled: !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('list_invoice_deal_links', { p_company_id: company!.id, p_status: status, p_search: search || null, p_limit: PAGE, p_offset: page * PAGE });
      if (error) throw error;
      return data as unknown as ListResult;
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['invoice_deal_links', company?.id] });
    queryClient.invalidateQueries({ queryKey: [REFERRAL_PARTNER_REPORT_KEY] });
  };

  const review = useMutation({
    mutationFn: async (v: { row: InvoiceRow; action: 'confirm' | 'reject' | 'reset'; dealId?: string }) => {
      const { error } = await supabase.rpc('set_invoice_deal_link', {
        p_company_id: company!.id, p_realm_id: v.row.realm_id, p_qb_invoice_id: v.row.qb_invoice_id, p_action: v.action, p_deal_id: v.dealId ?? null,
      });
      if (error) throw error;
      return v;
    },
    onSuccess: v => {
      toast.success(v.action === 'confirm' ? 'Invoice linked to the deal' : v.action === 'reject' ? 'Marked as not a deal' : 'Link removed');
      refresh();
    },
    onError: e => toast.error(e instanceof Error ? e.message : 'Could not save the link'),
  });

  const suggest = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('suggest_invoice_deal_links', { p_company_id: company!.id });
      if (error) throw error;
      return data as unknown as { suggestions_written: number; suggested_total: number; unmatched: number };
    },
    onSuccess: r => { toast.success(`${r.suggestions_written} new or updated suggestion${r.suggestions_written === 1 ? '' : 's'} · ${r.unmatched} invoices still unmatched`); refresh(); },
    onError: e => toast.error(e instanceof Error ? e.message : 'Could not look for matches'),
  });

  const rows = data?.rows ?? [];
  const total = data?.total_count ?? 0;
  const busy = review.isPending;

  return (
    <section className={`${liquidGlassCard} p-3 space-y-2.5`} aria-labelledby="il-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="il-title" className={liquidGlassSectionTitle}>Invoice links</h3>
          <p className="mt-0.5 max-w-2xl text-[10px] text-muted-foreground">
            Tie each QuickBooks invoice to the deal it belongs to. Only confirmed links count toward invoiced revenue. Suggestions are never confirmed automatically, and nothing in QuickBooks is changed.
          </p>
        </div>
        <Button size="sm" className="h-7 gap-1.5 text-[11px]" onClick={() => suggest.mutate()} disabled={suggest.isPending || !company?.id}>
          <Sparkles className="h-3.5 w-3.5" /> {suggest.isPending ? 'Looking…' : 'Find matches'}
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Link status" className="inline-flex h-7 items-center rounded-md border border-border bg-muted/30 p-0.5">
          {STATUSES.map(s => (
            <button key={s.key} type="button" role="tab" aria-selected={status === s.key} onClick={() => setMany({ il_status: s.key === 'suggested' ? null : s.key, il_page: null })}
              className={cn('h-6 rounded px-2.5 text-[11px] font-medium transition-colors', status === s.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {s.label} <span className="font-mono tabular-nums opacity-80">{data?.counts?.[s.key]?.invoices ?? 0}</span>
            </button>
          ))}
        </div>
        <form className="relative" onSubmit={e => { e.preventDefault(); setMany({ il_q: draft.trim() || null, il_page: null }); }}>
          <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={draft} onChange={e => setDraft(e.target.value)} placeholder="Search customer, invoice or deal…" aria-label="Search invoices" className="h-7 w-64 pl-7 text-xs" />
        </form>
      </div>
      {data?.counts?.[status] && (
        <p className="text-[11px] text-muted-foreground">
          {STATUSES.find(s => s.key === status)!.label}: {data.counts[status]!.invoices.toLocaleString()} invoices · {formatUSDFromDollars(data.counts[status]!.amount)} invoiced
        </p>
      )}

      {isError && <p role="alert" className="text-xs text-amber-400">Could not load invoices: {error instanceof Error ? error.message : 'please try again.'}</p>}
      <div className="overflow-x-auto">
        <Table className="min-w-[920px] text-xs" data-testid="il-table">
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Invoice</TableHead>
              <TableHead className="text-right">Invoiced</TableHead>
              <TableHead>{status === 'suggested' ? 'Suggested deal' : 'Deal'}</TableHead>
              <TableHead>Why</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading && <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">Loading invoices…</TableCell></TableRow>}
            {!isLoading && rows.length === 0 && (
              <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted-foreground">
                {status === 'suggested' ? 'No suggestions waiting. Use Find matches to look again.' : 'No invoices here.'}
              </TableCell></TableRow>
            )}
            {rows.map(r => (
              <TableRow key={`${r.realm_id}:${r.qb_invoice_id}`} data-testid="il-row">
                <TableCell className="whitespace-nowrap font-mono tabular-nums">{r.txn_date ?? '—'}</TableCell>
                <TableCell className="max-w-52">
                  <p className="truncate font-medium text-foreground">{r.customer_company || r.customer_name || '—'}</p>
                  {r.customer_company && r.customer_name && r.customer_company !== r.customer_name && <p className="truncate text-[10px] text-muted-foreground">{r.customer_name}</p>}
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <span className="font-mono">{r.doc_number ?? r.qb_invoice_id}</span>
                  <span className="ml-1.5 text-[10px] text-muted-foreground">{entityLabel.get(r.realm_id) ?? ''}</span>
                </TableCell>
                <TableCell className="text-right font-mono tabular-nums">{formatUSDFromDollars(Number(r.total_amt) || 0)}</TableCell>
                <TableCell className="max-w-48 truncate">{r.deal_name ?? <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell className="max-w-72 text-[11px] text-muted-foreground">{r.match_reason ?? (status === 'unmatched' ? 'No deal matched by name, email or domain' : '—')}</TableCell>
                <TableCell>
                  <div className="flex flex-wrap justify-end gap-1">
                    {status === 'suggested' && (
                      <Button size="sm" className="h-6 px-2 text-[11px]" disabled={busy} onClick={() => review.mutate({ row: r, action: 'confirm' })}>Confirm</Button>
                    )}
                    {status !== 'rejected' && (
                      <DealSearchPicker
                        initialQuery={status === 'unmatched' ? (r.customer_company || r.customer_name || '').slice(0, 30) : ''}
                        onPick={d => review.mutate({ row: r, action: 'confirm', dealId: d.id })}
                        trigger={<Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={busy}>{status === 'unmatched' ? 'Pick a deal' : status === 'confirmed' ? 'Change deal' : 'Pick another deal'}</Button>}
                      />
                    )}
                    {(status === 'suggested' || status === 'unmatched') && (
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={busy} onClick={() => review.mutate({ row: r, action: 'reject' })}>Not a deal</Button>
                    )}
                    {(status === 'confirmed' || status === 'rejected') && (
                      <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" disabled={busy} onClick={() => review.mutate({ row: r, action: 'reset' })}>Undo</Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>{total === 0 ? '0 invoices' : `${page * PAGE + 1}–${Math.min(total, page * PAGE + rows.length)} of ${total.toLocaleString()} invoices`}</span>
        <div className="flex gap-1">
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={page === 0} onClick={() => setMany({ il_page: page <= 1 ? null : String(page - 1) })}>Previous</Button>
          <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" disabled={(page + 1) * PAGE >= total} onClick={() => setMany({ il_page: String(page + 1) })}>Next</Button>
        </div>
      </div>
    </section>
  );
}
