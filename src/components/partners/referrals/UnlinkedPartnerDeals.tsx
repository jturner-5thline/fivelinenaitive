import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertTriangle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { lastContactLabel } from '@/lib/channelPartnerDisplay';
import { REFERRAL_PARTNER_REPORT_KEY } from '@/hooks/useReferralPartnerReport';
import { ChannelPartnerPicker } from '@/components/partners/ChannelPartnerSelect';

type Row = { id: string; company: string | null; stage: string | null; pipeline_id: string | null; referred_by: string | null; created_at: string };
type PipelineRow = { id: string; stages: Array<{ id?: string; label?: string }> | null };

/** Deals marked Sourced Via = Channel Partner that do not say which partner, with a "Link partner" action. */
export function UnlinkedPartnerDeals() {
  const { company } = useCompany();
  const queryClient = useQueryClient();
  const queryKey = ['unlinked_partner_deals', company?.id];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    enabled: !!company?.id,
    queryFn: async () => {
      const [dealsRes, pipesRes] = await Promise.all([
        supabase.from('deals').select('id, company, stage, pipeline_id, referred_by, created_at')
          .eq('company_id', company!.id).ilike('sourced_via', 'channel partner').is('channel_partner_id', null)
          .order('created_at', { ascending: false }).order('id').limit(500),
        supabase.from('deal_pipelines').select('id, stages').eq('company_id', company!.id),
      ]);
      if (dealsRes.error) throw dealsRes.error;
      if (pipesRes.error) throw pipesRes.error;
      const labels = new Map<string, string>();
      for (const p of (pipesRes.data ?? []) as unknown as PipelineRow[]) for (const s of p.stages ?? []) if (s.id && s.label) labels.set(`${p.id}:${s.id}`, s.label);
      return ((dealsRes.data ?? []) as Row[]).map(d => ({ ...d, stageLabel: d.stage ? labels.get(`${d.pipeline_id}:${d.stage}`) ?? d.stage : '—' }));
    },
  });

  const link = async (dealId: string, partnerId: string | null) => {
    if (!partnerId) return;
    const { error } = await supabase.from('deals').update({ channel_partner_id: partnerId }).eq('id', dealId);
    if (error) return toast.error('Could not link the partner');
    toast.success('Partner linked to the deal');
    queryClient.invalidateQueries({ queryKey });
    queryClient.invalidateQueries({ queryKey: ['channel_partner_deals'] });
    queryClient.invalidateQueries({ queryKey: ['deal_channel_partner', dealId] });
    queryClient.invalidateQueries({ queryKey: [REFERRAL_PARTNER_REPORT_KEY] });
  };

  const rows = data ?? [];
  return (
    <section className="rounded-md border border-[rgba(126,184,247,0.22)] p-2.5" aria-labelledby="unlinked-partner-deals-title">
      <div className="flex items-center gap-2">
        {rows.length > 0 && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden />}
        <h4 id="unlinked-partner-deals-title" className="text-xs font-semibold text-foreground">Unlinked partner deals</h4>
        <span className="font-mono text-xs tabular-nums text-muted-foreground" data-testid="unlinked-partner-deals-count">{isLoading ? '…' : rows.length}</span>
      </div>
      <p className="mt-0.5 text-[10px] text-muted-foreground">Deals sourced via Channel Partner with no partner picked. Link each one so it counts for the right partner.</p>
      {isError && <p role="alert" className="mt-2 text-[11px] text-amber-400">Could not load these deals.</p>}
      {!isLoading && !isError && rows.length === 0 && <p className="mt-2 text-[11px] text-muted-foreground">Every channel partner deal is linked to a partner.</p>}
      {rows.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <Table className="min-w-[640px] text-xs">
            <TableHeader>
              <TableRow>
                <TableHead>Deal</TableHead><TableHead>Stage</TableHead><TableHead>Referred by</TableHead><TableHead>Created</TableHead><TableHead className="text-right">Link partner</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(d => (
                <TableRow key={d.id} data-testid="unlinked-partner-deal">
                  <TableCell className="max-w-56 truncate font-medium"><Link to={`/deal/${d.id}`} className="hover:underline">{d.company ?? 'Unnamed deal'}</Link></TableCell>
                  <TableCell className="whitespace-nowrap">{d.stageLabel}</TableCell>
                  <TableCell className="max-w-40 truncate">{d.referred_by || '—'}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono tabular-nums">{lastContactLabel(d.created_at)}</TableCell>
                  <TableCell className="text-right"><ChannelPartnerPicker value={null} onChange={id => link(d.id, id)} placeholder="Link partner" triggerClassName="h-7 w-44 justify-between text-xs" hideNone /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}
