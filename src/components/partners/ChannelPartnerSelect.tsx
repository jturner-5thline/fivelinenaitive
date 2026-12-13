import type { CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isChannelPartnerSource } from '@/lib/channelPartnerDisplay';
import { isChannelPartnerMissing } from '@/lib/crm/companyReuse';
import { AlertTriangle } from 'lucide-react';

type Option = { id: string; name: string };
const NONE = '__none__';

/** Dropdown of the workspace's channel partners. */
export function ChannelPartnerSelect({ value, onChange, disabled, triggerClassName, triggerStyle, contentClassName, contentStyle, inCreateDeal }: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  triggerClassName?: string;
  triggerStyle?: CSSProperties;
  contentClassName?: string;
  contentStyle?: CSSProperties;
  inCreateDeal?: boolean;
}) {
  const { company } = useCompany();
  const { data: options = [], isLoading } = useQuery({
    queryKey: ['channel_partner_options', company?.id],
    enabled: !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from('channel_partners').select('id, crm_companies(name)').eq('company_id', company!.id);
      if (error) throw error;
      return ((data ?? []) as unknown as Array<{ id: string; crm_companies: { name: string } | null }>)
        .map(r => ({ id: r.id, name: r.crm_companies?.name ?? 'Unknown company' }))
        .sort((a, b) => a.name.localeCompare(b.name)) as Option[];
    },
  });
  return (
    <Select value={value ?? ''} onValueChange={v => onChange(v === NONE ? null : v)} disabled={disabled}>
      <SelectTrigger aria-label="Channel partner" className={triggerClassName ?? 'w-full h-8 text-sm'} style={triggerStyle}>
        <SelectValue placeholder={isLoading ? 'Loading…' : 'Which partner?'} />
      </SelectTrigger>
      <SelectContent {...(inCreateDeal ? { 'data-create-deal-popover': true } : {})} className={contentClassName} style={contentStyle} side="bottom" align="start">
        <SelectItem value={NONE}>None</SelectItem>
        {options.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
        {!isLoading && options.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No channel partners yet. Add one on the Sales &amp; BD page.</p>}
      </SelectContent>
    </Select>
  );
}

/** Deal page: asks which partner once Sourced Via is Channel Partner, and keeps showing a linked partner. */
export function DealChannelPartnerField({ dealId, sourcedVia }: { dealId: string; sourcedVia?: string | null }) {
  const queryClient = useQueryClient();
  const queryKey = ['deal_channel_partner', dealId];
  const { data: partnerId = null, isLoading } = useQuery({
    queryKey,
    enabled: !!dealId,
    queryFn: async () => {
      const { data, error } = await supabase.from('deals').select('channel_partner_id').eq('id', dealId).maybeSingle();
      if (error) throw error;
      return data?.channel_partner_id ?? null;
    },
  });
  if (!isChannelPartnerSource(sourcedVia) && !partnerId) return null;
  const save = async (id: string | null) => {
    const prev = partnerId;
    queryClient.setQueryData(queryKey, id);
    const { error } = await supabase.from('deals').update({ channel_partner_id: id }).eq('id', dealId);
    if (error) {
      queryClient.setQueryData(queryKey, prev);
      toast.error('Could not save the channel partner');
      return;
    }
    queryClient.invalidateQueries({ queryKey: ['channel_partner_deals'] });
  };
  return (
    <div className="flex flex-col gap-1 mt-2">
      <span className="text-muted-foreground text-xs font-medium">Channel Partner</span>
      <ChannelPartnerSelect value={partnerId} onChange={save} disabled={isLoading} />
      {!isLoading && isChannelPartnerMissing({ sourced_via: sourcedVia, channel_partner_id: partnerId }) && (
        <p role="alert" className="flex items-center gap-1 text-xs font-medium text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> Pick the channel partner
        </p>
      )}
    </div>
  );
}
