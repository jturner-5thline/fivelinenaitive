import { useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { isChannelPartnerMissing } from '@/lib/crm/companyReuse';
import { AlertTriangle, Check, ChevronsUpDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Button } from '@/components/ui/button';
import { useCanEditPartnerRules } from '@/hooks/usePartnerRules';
import { REFERRAL_PARTNER_REPORT_KEY } from '@/hooks/useReferralPartnerReport';
import { cn } from '@/lib/utils';

type Option = { id: string; name: string };
const NONE = '__none__';

/** The workspace's channel partners, by name. */
function useChannelPartnerOptions() {
  const { company } = useCompany();
  return useQuery({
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
}

/** Searchable channel partner picker: type to filter, pick one, or clear with "None". */
export function ChannelPartnerPicker({ value, onChange, disabled, placeholder = 'Search partners…', triggerClassName, hideNone }: {
  value: string | null;
  onChange: (id: string | null) => void;
  disabled?: boolean;
  placeholder?: string;
  triggerClassName?: string;
  hideNone?: boolean;
}) {
  const { data: options = [], isLoading } = useChannelPartnerOptions();
  const [open, setOpen] = useState(false);
  const current = options.find(o => o.id === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label="Channel partner" disabled={disabled}
          className={cn('h-8 w-full justify-between px-3 text-sm font-normal', !current && 'text-muted-foreground', triggerClassName)}>
          <span className="truncate">{isLoading ? 'Loading…' : current?.name ?? (value ? 'Unknown partner' : placeholder)}</span>
          <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        {/* Plain "contains" match on the partner name (the id after the bar only keeps values unique). */}
        <Command filter={(itemValue, search) => (itemValue.split('|')[0].toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0)}>
          <CommandInput placeholder="Search channel partners…" aria-label="Search channel partners" />
          <CommandList>
            <CommandEmpty>{options.length === 0 ? 'No channel partners yet. Add one on the Sales & BD page.' : 'No partner matches.'}</CommandEmpty>
            <CommandGroup>
              {!hideNone && (
                <CommandItem value="none" onSelect={() => { onChange(null); setOpen(false); }}>
                  <Check className={cn('mr-2 h-3.5 w-3.5', value ? 'opacity-0' : 'opacity-100')} aria-hidden /> None
                </CommandItem>
              )}
              {options.map(o => (
                <CommandItem key={o.id} value={`${o.name}|${o.id}`} onSelect={() => { onChange(o.id); setOpen(false); }}>
                  <Check className={cn('mr-2 h-3.5 w-3.5', value === o.id ? 'opacity-100' : 'opacity-0')} aria-hidden /> {o.name}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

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
  const { data: options = [], isLoading } = useChannelPartnerOptions();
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

/** Deal page: set, change or clear the deal's channel partner. The change is written to the deal audit log by the database. */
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
  const save = async (id: string | null) => {
    const prev = partnerId;
    if (id === prev) return;
    queryClient.setQueryData(queryKey, id);
    const { error } = await supabase.from('deals').update({ channel_partner_id: id }).eq('id', dealId);
    if (error) {
      queryClient.setQueryData(queryKey, prev);
      toast.error('Could not save the channel partner');
      return;
    }
    toast.success(id ? 'Channel partner saved' : 'Channel partner cleared');
    queryClient.invalidateQueries({ queryKey: ['channel_partner_deals'] });
    queryClient.invalidateQueries({ queryKey: ['unlinked_partner_deals'] });
    queryClient.invalidateQueries({ queryKey: ['deal_referral_credit', dealId] });
    queryClient.invalidateQueries({ queryKey: [REFERRAL_PARTNER_REPORT_KEY] });
  };
  return (
    <div className="flex flex-col gap-1 mt-2">
      <span className="text-muted-foreground text-xs font-medium">Channel Partner</span>
      <ChannelPartnerPicker value={partnerId} onChange={save} disabled={isLoading} placeholder="None" />
      {!isLoading && isChannelPartnerMissing({ sourced_via: sourcedVia, channel_partner_id: partnerId }) && (
        <p role="alert" className="flex items-center gap-1 text-xs font-medium text-amber-400">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden /> Pick the channel partner
        </p>
      )}
    </div>
  );
}

const CREDIT_LABEL: Record<string, string> = { referral: 'counts as a referral deal', channel_partner: 'counts as a channel partner deal' };

/**
 * Deal page: "Counted as referral" (Auto / Yes / No). Auto follows Sourced Via; Yes / No override it in every
 * referral and partner metric. Only Partner Rules admins can change it (also enforced by the database, which audits it).
 */
export function CountedAsReferralField({ dealId, sourcedVia }: { dealId: string; sourcedVia?: string | null }) {
  const queryClient = useQueryClient();
  const canEdit = useCanEditPartnerRules();
  const queryKey = ['deal_referral_credit', dealId, sourcedVia ?? ''];
  const { data, isLoading } = useQuery({
    queryKey,
    enabled: !!dealId,
    queryFn: async () => {
      const [dealRes, creditRes] = await Promise.all([
        supabase.from('deals').select('counted_as_referral').eq('id', dealId).maybeSingle(),
        // Shared backend definition of a referral-credited deal.
        supabase.from('referral_credited_deals').select('credit_type').eq('deal_id', dealId).maybeSingle(),
      ]);
      if (dealRes.error) throw dealRes.error;
      if (creditRes.error) throw creditRes.error;
      return { counted: dealRes.data?.counted_as_referral ?? null, credit: creditRes.data?.credit_type ?? null };
    },
  });
  const value = data?.counted === true ? 'yes' : data?.counted === false ? 'no' : 'auto';
  const save = async (next: string) => {
    if (next === value) return;
    const counted = next === 'yes' ? true : next === 'no' ? false : null;
    const { error } = await supabase.from('deals').update({ counted_as_referral: counted }).eq('id', dealId);
    if (error) return toast.error(/Partner Rules admins/i.test(error.message) ? 'Only Partner Rules admins can change this' : 'Could not save "Counted as referral"');
    toast.success('"Counted as referral" saved');
    queryClient.invalidateQueries({ queryKey: ['deal_referral_credit', dealId] });
    queryClient.invalidateQueries({ queryKey: [REFERRAL_PARTNER_REPORT_KEY] });
  };
  const outcome = data?.credit ? CREDIT_LABEL[data.credit] ?? 'counts as a referral deal' : 'not counted in referral or partner numbers';
  return (
    <div className="flex flex-col gap-1 mt-2">
      <span className="text-muted-foreground text-xs font-medium">Counted as referral</span>
      <Select value={value} onValueChange={save} disabled={isLoading || !canEdit}>
        <SelectTrigger aria-label="Counted as referral" className="w-full h-8 text-sm"><SelectValue /></SelectTrigger>
        <SelectContent side="bottom" align="start">
          <SelectItem value="auto">Auto (follow Sourced Via)</SelectItem>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
        </SelectContent>
      </Select>
      {!isLoading && (
        <p className="text-[11px] text-muted-foreground" data-testid="counted-as-referral-outcome">
          {value === 'auto' ? 'Auto: ' : 'Override: '}{outcome}.{!canEdit ? ' Only Partner Rules admins can change this.' : ''}
        </p>
      )}
    </div>
  );
}
