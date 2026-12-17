import { useMemo, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { liquidGlassCard, liquidGlassSectionTitle } from '@/components/metrics/liquidGlass';
import { formatUSDFromDollars } from '@/lib/formatters/currency';
import { lastContactLabel } from '@/lib/channelPartnerDisplay';
import { useReferralPartnerReport } from '@/hooks/useReferralPartnerReport';
import { cn } from '@/lib/utils';
import {
  METRIC_HELP, NO_TIER, SORT_KEYS, SOURCE_TYPE_LABELS, filterSources, sortSources, totalsRow,
  type FirmCell, type MetricKey, type ReportMonths, type ReportSource, type SortKey, type SourceType,
} from '@/lib/dashboardTiles/referralPartnerReport';

const money = (v: number) => (v === 0 ? '$0' : formatUSDFromDollars(v));
const hours = (v: number) => `${v.toLocaleString(undefined, { maximumFractionDigits: 1 })} h`;
const perHour = (v: number | null) => (v === null ? 'no meetings' : `${money(Math.round(v))}/h`);

function Help({ metric, children }: { metric: MetricKey; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-help underline decoration-dotted decoration-muted-foreground/50 underline-offset-2">{children}</span>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-72 text-[11px] font-normal normal-case leading-snug">
        <span className="font-medium">How this is calculated: </span>{METRIC_HELP[metric]}
      </TooltipContent>
    </Tooltip>
  );
}

const FIRM_COLUMNS: Array<{ key: keyof FirmCell; label: string; help: MetricKey; money?: boolean }> = [
  { key: 'deals_added', label: 'Added', help: 'deals_added' },
  { key: 'qualified', label: 'Qualified', help: 'qualified' },
  { key: 'signed', label: 'Signed', help: 'signed' },
  { key: 'invoiced_revenue', label: 'Invoiced', help: 'invoiced_revenue', money: true },
];
const FIRM_GROUPS = [['referral', 'Referral deals'], ['channel_partner', 'Channel partner deals'], ['combined', 'Combined']] as const;

const SOURCE_COLUMNS: Array<{ key: SortKey; label: string; help?: MetricKey; align?: 'right' }> = [
  { key: 'name', label: 'Source' },
  { key: 'type', label: 'Type', help: 'type' },
  { key: 'tier_or_stage', label: 'Tier / stage', help: 'tier_or_stage' },
  { key: 'deals_added', label: 'Deals added', help: 'deals_added', align: 'right' },
  { key: 'qualified', label: 'Qualified', help: 'qualified', align: 'right' },
  { key: 'signed', label: 'Signed', help: 'signed', align: 'right' },
  { key: 'invoiced_revenue', label: 'Invoiced revenue', help: 'invoiced_revenue', align: 'right' },
  { key: 'qualified_pipeline', label: 'Qualified pipeline $', help: 'qualified_pipeline', align: 'right' },
  { key: 'last_touch_at', label: 'Last touch', help: 'last_touch_at', align: 'right' },
  { key: 'bd_hours', label: 'BD hours', help: 'bd_hours', align: 'right' },
  { key: 'revenue_per_bd_hour', label: 'Revenue / BD hour', help: 'revenue_per_bd_hour', align: 'right' },
  { key: 'pipeline_per_bd_hour', label: 'Pipeline $ / BD hour', help: 'pipeline_per_bd_hour', align: 'right' },
];

const hasActivity = (r: ReportSource) => r.deals_added > 0 || r.qualified > 0 || r.signed > 0 || r.invoiced_revenue > 0 || r.qualified_pipeline > 0 || r.bd_hours > 0;

/** Sales & BD → Referrals & Partners: firm view by year and the per-source table. Read-only. */
export function ReferralsPartnersTab() {
  const [params, setParams] = useSearchParams();
  // One call per change: react-router applies each setSearchParams against the current URL, so two calls in a row would drop the first.
  const setMany = (changes: Record<string, string | null>) => setParams(prev => {
    const next = new URLSearchParams(prev);
    for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
    return next;
  }, { replace: true });
  const set = (key: string, value: string | null) => setMany({ [key]: value });

  const months: ReportMonths = params.get('rp_months') === '24' ? 24 : 12;
  const typeParam = params.get('rp_type');
  const type: SourceType | 'all' = typeParam === 'referral' || typeParam === 'channel_partner' ? typeParam : 'all';
  const tier = params.get('rp_tier') || 'all';
  const showAll = params.get('rp_all') === '1';
  const [sortKeyRaw, sortDirRaw] = (params.get('rp_sort') || 'invoiced_revenue:desc').split(':');
  const sortKey: SortKey = (SORT_KEYS as readonly string[]).includes(sortKeyRaw) ? (sortKeyRaw as SortKey) : 'invoiced_revenue';
  const sortDir: 'asc' | 'desc' = sortDirRaw === 'asc' ? 'asc' : 'desc';

  const { data, isLoading, isError, error, refetch } = useReferralPartnerReport(months);

  const typed = useMemo(() => filterSources(data?.sources ?? [], { type }), [data, type]);
  const tierOptions = useMemo(() => [...new Set(typed.map(r => r.tier_or_stage ?? NO_TIER))].sort(), [typed]);
  const rows = useMemo(() => {
    const filtered = filterSources(typed, { tierOrStage: tier === 'all' ? null : [tier] });
    return sortSources(showAll ? filtered : filtered.filter(hasActivity), sortKey, sortDir);
  }, [typed, tier, showAll, sortKey, sortDir]);
  const hidden = useMemo(() => filterSources(typed, { tierOrStage: tier === 'all' ? null : [tier] }).length - rows.length, [typed, tier, rows]);
  const totals = useMemo(() => totalsRow(rows), [rows]);
  const filtersOn = type !== 'all' || tier !== 'all' || !showAll;

  const onSort = (key: SortKey) => set('rp_sort', `${key}:${sortKey === key && sortDir === 'desc' ? 'asc' : 'desc'}`);

  if (isLoading) return <div className={`${liquidGlassCard} p-6 text-sm text-muted-foreground`} role="status">Loading referral and partner numbers…</div>;
  if (isError || !data) {
    return (
      <div className={`${liquidGlassCard} p-6 text-sm`} role="alert">
        <p className="text-amber-400">Could not load the referral and partner numbers.</p>
        <p className="mt-1 text-xs text-muted-foreground">{error instanceof Error ? error.message : 'Please try again.'}</p>
        <button type="button" onClick={() => refetch()} className="mt-2 text-xs font-medium text-primary underline underline-offset-2">Try again</button>
      </div>
    );
  }

  const confirmed = data.coverage.confirmed_invoice_links ?? 0;
  const meetingCount = (data.coverage.recorded_meetings ?? 0) + (data.coverage.calendar_meetings ?? 0);

  return (
    <TooltipProvider delayDuration={150}>
      <div className="space-y-6">
        <section className={`${liquidGlassCard} p-3 space-y-2.5`} aria-labelledby="rp-firm-title">
          <div>
            <h3 id="rp-firm-title" className={liquidGlassSectionTitle}>Firm view by year</h3>
            <p className="mt-0.5 text-[10px] text-muted-foreground">Calendar years from December 2022 · referral deals and channel partner deals shown separately · internal referrers excluded</p>
          </div>
          <div className="overflow-x-auto">
            <Table className="min-w-[860px] text-xs" data-testid="rp-firm-table">
              <TableHeader>
                <TableRow>
                  <TableHead rowSpan={2} className="align-bottom">Year</TableHead>
                  {FIRM_GROUPS.map(([key, label]) => <TableHead key={key} colSpan={4} className="border-l border-border text-center text-foreground">{label}</TableHead>)}
                </TableRow>
                <TableRow>
                  {FIRM_GROUPS.flatMap(([group]) => FIRM_COLUMNS.map((c, i) => (
                    <TableHead key={`${group}-${c.key}`} className={cn('text-right', i === 0 && 'border-l border-border')}><Help metric={c.help}>{c.label}</Help></TableHead>
                  )))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.firm_view.map(y => (
                  <TableRow key={y.year}>
                    <TableCell className="font-medium">{y.year}{y.year === 2022 ? ' (Dec)' : ''}</TableCell>
                    {FIRM_GROUPS.flatMap(([group]) => FIRM_COLUMNS.map((c, i) => (
                      <TableCell key={`${group}-${c.key}`} data-testid={`rp-firm-${y.year}-${group}-${c.key}`} className={cn('text-right font-mono tabular-nums', i === 0 && 'border-l border-border', group === 'combined' && 'font-semibold')}>
                        {c.money ? money(y[group][c.key]) : y[group][c.key]}
                      </TableCell>
                    )))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {confirmed === 0 && (
            <p className="text-[11px] text-amber-400">Invoiced revenue is $0 because no invoice has been confirmed against a deal yet. Review them on the Invoice links tab.</p>
          )}
        </section>

        <section className={`${liquidGlassCard} p-3 space-y-2.5`} aria-labelledby="rp-source-title">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 id="rp-source-title" className={liquidGlassSectionTitle}>By referrer and channel partner</h3>
              <p className="mt-0.5 text-[10px] text-muted-foreground">
                Trailing {months} months · {lastContactLabel(data.window.start)} – {lastContactLabel(data.window.end)} · BD hours from {meetingCount.toLocaleString()} synced meetings and recordings
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label="Period" className="inline-flex h-7 items-center rounded-md border border-border bg-muted/30 p-0.5">
                {([12, 24] as const).map(m => (
                  <button key={m} type="button" role="tab" aria-selected={months === m} onClick={() => set('rp_months', m === 12 ? null : '24')}
                    className={cn('h-6 rounded px-2.5 text-[11px] font-medium transition-colors', months === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
                    Trailing {m} months
                  </button>
                ))}
              </div>
              <Select value={type} onValueChange={v => setMany({ rp_type: v === 'all' ? null : v, rp_tier: null })}>
                <SelectTrigger aria-label="Filter by type" className="h-7 w-40 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All types</SelectItem>
                  <SelectItem value="referral">Referral</SelectItem>
                  <SelectItem value="channel_partner">Channel partner</SelectItem>
                </SelectContent>
              </Select>
              <Select value={tierOptions.includes(tier) ? tier : 'all'} onValueChange={v => set('rp_tier', v === 'all' ? null : v)}>
                <SelectTrigger aria-label="Filter by tier or stage" className="h-7 w-40 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All tiers / stages</SelectItem>
                  {tierOptions.map(t => <SelectItem key={t} value={t}>{t === NO_TIER ? 'No tier / stage' : t}</SelectItem>)}
                </SelectContent>
              </Select>
              <label className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <Switch checked={showAll} onCheckedChange={v => set('rp_all', v ? '1' : null)} aria-label="Show sources with no activity" />
                Show sources with no activity
              </label>
            </div>
          </div>

          <div className="overflow-x-auto">
            <Table className="min-w-[1100px] text-xs" data-testid="rp-source-table">
              <TableHeader>
                <TableRow>
                  {SOURCE_COLUMNS.map(c => {
                    const active = sortKey === c.key;
                    const Icon = active ? (sortDir === 'asc' ? ArrowUp : ArrowDown) : ArrowUpDown;
                    return (
                      <TableHead key={c.key} aria-sort={active ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('whitespace-nowrap', c.align === 'right' && 'text-right')}>
                        <span className={cn('inline-flex items-center gap-1', c.align === 'right' && 'justify-end')}>
                          {c.help ? <Help metric={c.help}>{c.label}</Help> : c.label}
                          <button type="button" onClick={() => onSort(c.key)} aria-label={`Sort by ${c.label}`} className={cn('rounded p-0.5 hover:text-foreground', active ? 'text-primary' : 'text-muted-foreground/60')}>
                            <Icon className="h-3 w-3" aria-hidden />
                          </button>
                        </span>
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={SOURCE_COLUMNS.length} className="py-6 text-center text-muted-foreground">No sources match these filters.</TableCell></TableRow>
                )}
                {rows.map(r => (
                  <TableRow key={r.key} data-testid="rp-source-row">
                    <TableCell className="max-w-56">
                      <p className="truncate font-medium text-foreground">{r.name}</p>
                      {r.company_name && r.company_name !== r.name && <p className="truncate text-[10px] text-muted-foreground">{r.company_name}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{SOURCE_TYPE_LABELS[r.type]}</TableCell>
                    <TableCell className="whitespace-nowrap">{r.tier_or_stage ?? '—'}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{r.deals_added}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{r.qualified}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{r.signed}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{money(r.invoiced_revenue)}</TableCell>
                    <TableCell className="text-right font-mono tabular-nums">{money(r.qualified_pipeline)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">{lastContactLabel(r.last_touch_at)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">{r.bd_hours > 0 ? hours(r.bd_hours) : <span className="font-sans text-muted-foreground">no meetings</span>}</TableCell>
                    <TableCell className={cn('whitespace-nowrap text-right font-mono tabular-nums', r.revenue_per_bd_hour === null && 'font-sans text-muted-foreground')}>{perHour(r.revenue_per_bd_hour)}</TableCell>
                    <TableCell className={cn('whitespace-nowrap text-right font-mono tabular-nums', r.pipeline_per_bd_hour === null && 'font-sans text-muted-foreground')}>{perHour(r.pipeline_per_bd_hour)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow data-testid="rp-source-totals" className="font-semibold">
                  <TableCell colSpan={3}>Total · {totals.sources} source{totals.sources === 1 ? '' : 's'}{filtersOn ? ' shown' : ''}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{totals.deals_added}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{totals.qualified}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{totals.signed}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{money(totals.invoiced_revenue)}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{money(totals.qualified_pipeline)}</TableCell>
                  <TableCell />
                  <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">{totals.bd_hours > 0 ? hours(totals.bd_hours) : 'no meetings'}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">{perHour(totals.revenue_per_bd_hour)}</TableCell>
                  <TableCell className="whitespace-nowrap text-right font-mono tabular-nums">{perHour(totals.pipeline_per_bd_hour)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
          <p className="text-[10px] text-muted-foreground">
            {hidden > 0 ? `${hidden} source${hidden === 1 ? '' : 's'} with no deals, revenue, pipeline or meetings in this period are hidden. ` : ''}
            {!data.tiers_available ? 'Referral tiers could not be loaded. ' : ''}
            Hover a column title to see how it is calculated.
          </p>
        </section>
      </div>
    </TooltipProvider>
  );
}
