import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ExternalLink, Mail, Star, User } from 'lucide-react';
import { toast } from 'sonner';
import { format } from 'date-fns';
import { formatUSDFromDollars } from '@/lib/formatters/currency';
import { supabase } from '@/integrations/supabase/client';
import { useCompany } from '@/hooks/useCompany';
import { useDealReferralSources } from '@/hooks/useDealReferralSources';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { useTeamMembers } from '@/hooks/useTeamMembers';
import { useChannelPartnerSignals } from '@/hooks/useChannelPartnerSignals';
import { lastContactLabel, nextCheckInLabel } from '@/lib/channelPartnerDisplay';
import { cn } from '@/lib/utils';
import { ChannelPartnerActivityHistory } from './ChannelPartnerActivityHistory';
import { ChannelPartnerStatusNotes } from './ChannelPartnerStatusNotes';

type ContactFlags = { contact_id: string; is_primary: boolean; receives_partner_newsletter: boolean };
type PartnerTask = { id: string; title: string; due_date: string | null; assigned_to: string | null; status: string };
type PartnerDeal = { id: string; company: string | null; stage: string | null; pipeline_id: string | null; value: number | null; created_at: string };
type PipelineStages = { id: string; name: string; stages: unknown };
const OPEN_TASK_FILTER = '(complete,completed,done,cancelled,canceled)';

type Contact = { id: string; full_name: string | null; first_name: string | null; last_name: string | null; email: string | null; job_title: string | null };

const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase();

export function ChannelPartnerDetailDialog({ partnerId, crmCompanyId, name, onOpenChange }: { partnerId: string | null; crmCompanyId: string | null; name: string; onOpenChange: (o: boolean) => void }) {
  const { company } = useCompany();
  const navigate = useNavigate();
  const open = !!crmCompanyId;

  const { data: info, isLoading: infoLoading } = useQuery({
    queryKey: ['channel_partner_company', crmCompanyId],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('crm_companies').select('id, name, description, domain, website_url').eq('id', crmCompanyId!).maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const { data: contacts = [], isLoading: contactsLoading } = useQuery({
    queryKey: ['channel_partner_contacts', crmCompanyId, company?.id],
    enabled: open && !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('contacts')
        .select('id, full_name, first_name, last_name, email, job_title')
        .eq('crm_company_id', crmCompanyId!)
        .eq('org_company_id', company!.id)
        .order('full_name')
        .limit(200);
      if (error) throw error;
      return (data ?? []) as Contact[];
    },
  });

  const queryClient = useQueryClient();
  const { data: signals } = useChannelPartnerSignals();
  const signal = partnerId ? signals?.get(partnerId) : undefined;
  const nextCheckIn = nextCheckInLabel(signal?.next_check_in);
  const team = useTeamMembers();
  const memberName = useMemo(() => new Map(team.map(t => [t.id, t.display_name])), [team]);

  const flagsKey = ['channel_partner_contact_flags', partnerId];
  const { data: flags = [] } = useQuery({
    queryKey: flagsKey,
    enabled: open && !!partnerId,
    queryFn: async () => {
      const { data, error } = await supabase.from('channel_partner_contacts').select('contact_id, is_primary, receives_partner_newsletter').eq('channel_partner_id', partnerId!);
      if (error) throw error;
      return (data ?? []) as ContactFlags[];
    },
  });
  const flagFor = useMemo(() => new Map(flags.map(f => [f.contact_id, f])), [flags]);
  const [savingContact, setSavingContact] = useState<string | null>(null);
  const setContactFlags = async (contactId: string, patch: { is_primary?: boolean; receives_partner_newsletter?: boolean }) => {
    if (!partnerId) return;
    setSavingContact(contactId);
    const { error } = await supabase.rpc('set_channel_partner_contact', {
      p_partner_id: partnerId, p_contact_id: contactId,
      p_is_primary: patch.is_primary ?? null, p_receives_newsletter: patch.receives_partner_newsletter ?? null,
    });
    setSavingContact(null);
    if (error) { toast.error('Could not save the contact setting'); return; }
    await queryClient.invalidateQueries({ queryKey: flagsKey });
    queryClient.invalidateQueries({ queryKey: ['channel_partners'] });
  };

  const { data: openTasks = [], isLoading: tasksLoading } = useQuery({
    queryKey: ['channel_partner_tasks', partnerId, crmCompanyId],
    enabled: open && !!partnerId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('tasks')
        .select('id, title, due_date, assigned_to, status')
        .or(`channel_partner_id.eq.${partnerId},crm_company_id.eq.${crmCompanyId}`)
        .not('status', 'in', OPEN_TASK_FILTER)
        .is('completed_at', null)
        .is('archived_at', null)
        .order('due_date', { ascending: true, nullsFirst: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as PartnerTask[];
    },
  });

  const { data: partnerDeals = [], isLoading: dealsLoading } = useQuery({
    queryKey: ['channel_partner_deals', partnerId],
    enabled: open && !!partnerId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('deals')
        .select('id, company, stage, pipeline_id, value, created_at')
        .eq('channel_partner_id', partnerId!)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as PartnerDeal[];
    },
  });
  const { data: pipelines = [] } = useQuery({
    queryKey: ['channel_partner_deal_pipelines', company?.id],
    enabled: open && !!company?.id && partnerDeals.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('deal_pipelines').select('id, name, stages').eq('company_id', company!.id);
      if (error) throw error;
      return (data ?? []) as PipelineStages[];
    },
  });
  const stageLabel = (d: PartnerDeal) => {
    const pipeline = pipelines.find(p => p.id === d.pipeline_id);
    const stages = Array.isArray(pipeline?.stages) ? (pipeline!.stages as Array<{ id?: string; label?: string; name?: string }>) : [];
    const stage = stages.find(st => st.id === d.stage);
    return [pipeline?.name, stage?.label || stage?.name || d.stage].filter(Boolean).join(' · ');
  };

  // Same source the Referral Source Pipeline uses, plus manually added sources.
  const { referralSources } = useDealReferralSources({ ignoreDateRange: true });
  const { data: manual = [] } = useQuery({
    queryKey: ['referral_sources_contact_refs', company?.id],
    enabled: open && !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from('referral_sources').select('contact_id, contact_email, email, name').eq('company_id', company!.id);
      if (error) throw error;
      return data ?? [];
    },
  });

  const inPipeline = useMemo(() => {
    const ids = new Set<string>();
    const emails = new Set<string>();
    const names = new Set<string>();
    for (const r of referralSources) { if (r.contactId) ids.add(r.contactId); names.add(norm(r.referredBy)); }
    for (const m of manual) {
      if (m.contact_id) ids.add(m.contact_id);
      if (m.contact_email) emails.add(norm(m.contact_email));
      if (m.email) emails.add(norm(m.email));
      if (m.name) names.add(norm(m.name));
    }
    return (c: Contact) => {
      const full = c.full_name || [c.first_name, c.last_name].filter(Boolean).join(' ');
      return ids.has(c.id) || (!!c.email && emails.has(norm(c.email))) || (!!full && names.has(norm(full)));
    };
  }, [referralSources, manual]);

  const [expanded, setExpanded] = useState<string | null>(null);
  const dealsFor = (c: Contact) => {
    const full = norm(c.full_name || [c.first_name, c.last_name].filter(Boolean).join(' '));
    const seen = new Map<string, (typeof referralSources)[number]['deals'][number]>();
    for (const r of referralSources) {
      if (r.contactId === c.id || (!!full && norm(r.referredBy) === full)) {
        for (const d of r.deals) seen.set(d.id, d);
      }
    }
    return [...seen.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{info?.name || name}</DialogTitle>
          <DialogDescription>{info?.domain || 'Channel partner'}</DialogDescription>
        </DialogHeader>

        <ChannelPartnerStatusNotes partnerId={partnerId} />

        <dl className="grid grid-cols-2 gap-3 rounded-md border border-border px-3 py-2">
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Next check-in</dt>
            <dd className={cn('text-sm font-mono tabular-nums', nextCheckIn.overdue ? 'text-amber-400' : 'text-foreground')}>{nextCheckIn.text}</dd>
          </div>
          <div>
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Last contact</dt>
            <dd className="text-sm font-mono tabular-nums text-foreground">{lastContactLabel(signal?.last_contact_at)}</dd>
            {signal?.last_contact_source && <dd className="text-[10px] text-muted-foreground">{signal.last_contact_source}</dd>}
          </div>
        </dl>

        <section className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Open tasks ({openTasks.length})</h4>
          <div className="max-h-48 overflow-y-auto divide-y divide-border">
            {tasksLoading && <p className="text-xs text-muted-foreground py-2">Loading…</p>}
            {!tasksLoading && openTasks.length === 0 && <p className="text-xs text-muted-foreground py-2">No open tasks for this partner.</p>}
            {openTasks.map(t => {
              const due = nextCheckInLabel(t.due_date);
              return (
                <div key={t.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0">
                    <span className="block text-sm text-foreground truncate">{t.title}</span>
                    <span className="block text-[11px] text-muted-foreground truncate">{t.assigned_to ? memberName.get(t.assigned_to) || 'Unknown' : 'Unassigned'}</span>
                  </span>
                  <span className={cn('font-mono text-[11px] tabular-nums shrink-0', due.overdue ? 'text-amber-400' : 'text-muted-foreground')}>{t.due_date ? due.text : 'No due date'}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Deals from this partner ({partnerDeals.length})</h4>
          <div className="max-h-48 overflow-y-auto">
            {dealsLoading && <p className="text-xs text-muted-foreground py-2">Loading…</p>}
            {!dealsLoading && partnerDeals.length === 0 && <p className="text-xs text-muted-foreground py-2">No deals linked yet. Set a deal's Sourced Via to Channel Partner and pick this partner.</p>}
            {partnerDeals.map(d => (
              <button
                key={d.id}
                type="button"
                onClick={() => navigate(`/deal/${d.id}`)}
                className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-muted/40"
              >
                <span className="min-w-0">
                  <span className="block text-sm text-foreground truncate">{d.company || 'Untitled deal'}</span>
                  <span className="block text-[11px] text-muted-foreground truncate">{stageLabel(d)}</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-muted-foreground shrink-0">{d.value ? formatUSDFromDollars(d.value) : '—'}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-1">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Description</h4>
          <p className="text-sm text-foreground whitespace-pre-wrap">
            {infoLoading ? 'Loading…' : info?.description?.trim() || 'No description on file.'}
          </p>
        </section>

        <section className="space-y-1.5">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Contacts ({contacts.length})</h4>
          <div className="max-h-72 overflow-y-auto divide-y divide-border">
            {contactsLoading && <p className="text-xs text-muted-foreground py-2">Loading…</p>}
            {!contactsLoading && contacts.length === 0 && <p className="text-xs text-muted-foreground py-2">No contacts linked to this company.</p>}
            {contacts.map(c => {
              const full = c.full_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Unnamed contact';
              const referral = inPipeline(c);
              const deals = referral ? dealsFor(c) : [];
              const isOpen = expanded === c.id;
              const isPrimary = flagFor.get(c.id)?.is_primary ?? false;
              const newsletter = flagFor.get(c.id)?.receives_partner_newsletter ?? true;
              return (
                <div key={c.id} className="py-2">
                  <div className="flex items-start gap-2">
                  <button
                    type="button"
                    disabled={!referral}
                    onClick={() => setExpanded(isOpen ? null : c.id)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left disabled:cursor-default"
                    aria-expanded={referral ? isOpen : undefined}
                  >
                    {referral
                      ? <ChevronRight className={`h-3.5 w-3.5 mt-0.5 text-primary shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                      : <User className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-foreground truncate">{full}</p>
                      {c.job_title && <p className="text-[11px] text-muted-foreground truncate">{c.job_title}</p>}
                      {c.email && <p className="text-[11px] text-muted-foreground truncate flex items-center gap-1"><Mail className="h-3 w-3" />{c.email}</p>}
                      {referral && <p className="text-[11px] text-primary mt-0.5">Also in the Referral Source Pipeline · {deals.length} deal{deals.length === 1 ? '' : 's'} referred</p>}
                    </div>
                    {referral && <Badge variant="outline" className="text-[10px] border-primary/50 text-primary shrink-0">Referral source</Badge>}
                  </button>
                  {partnerId && (
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <button
                        type="button"
                        disabled={savingContact === c.id}
                        aria-pressed={isPrimary}
                        aria-label={isPrimary ? `${full} is the primary contact` : `Make ${full} the primary contact`}
                        onClick={() => setContactFlags(c.id, { is_primary: !isPrimary })}
                        className={cn('flex items-center gap-1 text-[10px]', isPrimary ? 'text-primary' : 'text-muted-foreground hover:text-foreground')}
                      >
                        <Star className={cn('h-3.5 w-3.5', isPrimary && 'fill-current')} />
                        {isPrimary ? 'Primary' : 'Make primary'}
                      </button>
                      <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                        Newsletter
                        <Switch
                          checked={newsletter}
                          disabled={savingContact === c.id}
                          aria-label={`${full} receives the partner newsletter`}
                          onCheckedChange={v => setContactFlags(c.id, { receives_partner_newsletter: v })}
                          className="scale-75 origin-right"
                        />
                      </label>
                    </div>
                  )}
                  </div>
                  {referral && isOpen && (
                    <div className="mt-2 ml-5 space-y-1">
                      {deals.length === 0 && <p className="text-[11px] text-muted-foreground">No referred deals on record.</p>}
                      {deals.map(d => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => navigate(`/deals/${d.id}`)}
                          className="flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left hover:bg-muted/40"
                        >
                          <span className="min-w-0">
                            <span className="block text-xs text-foreground truncate">{d.company}</span>
                            <span className="block text-[10px] text-muted-foreground truncate">{d.pipelineName} · {d.stage}{d.ndaEnteredAt ? ` · ${format(new Date(d.ndaEnteredAt), 'MMM d, yyyy')}` : ''}</span>
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-muted-foreground shrink-0">{d.value ? formatUSDFromDollars(d.value) : '—'}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        <ChannelPartnerActivityHistory partnerId={partnerId} />

        <Button variant="outline" size="sm" className="gap-1.5 self-start" onClick={() => navigate(`/crm-companies/${crmCompanyId}`)}>
          <ExternalLink className="h-3.5 w-3.5" /> Open company
        </Button>
      </DialogContent>
    </Dialog>
  );
}
