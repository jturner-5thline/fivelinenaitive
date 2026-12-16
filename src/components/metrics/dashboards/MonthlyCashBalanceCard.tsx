import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { useLocalStorageState } from '@/hooks/useLocalStorageState';
import { cn } from '@/lib/utils';
import {
  CASH_ENTITIES,
  cashLocalDate,
  cashTotal,
  fetchCashBalanceSeries,
  type CashMonth,
} from '@/lib/dashboardTiles/cashBalanceByEntity';

type CashView = 'bars' | 'lines';
const VIEW_KEY = 'controller-dashboard:cash-balance-view';
const QUERY_KEY = 'controller-cash-balance-by-entity';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Compact currency for the axis and bar labels: $1.2M, $545K, -$22K. */
const formatCashCompact = (value: number) => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(abs >= 100_000 ? 0 : 1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
};

const formatCashFull = (value: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);

interface DotProps { cx?: number; cy?: number; index?: number; payload?: ChartRow }

interface ChartRow {
  month: string;
  tick: string;
  source: CashMonth;
  total: number | null;
  /** Total only when every visible entity has a figure (the Total line gaps otherwise). */
  completeTotal: number | null;
  /** Top of the positive stack, where the total label sits. */
  labelY: number;
  totalLabel: string;
  [realmId: string]: unknown;
}

function CashTooltip({ active, payload, visible }: { active?: boolean; payload?: Array<{ payload: ChartRow }>; visible: Set<string> }) {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  const month = row.source;
  const points = month.points.filter((p) => visible.has(p.realmId));
  const total = cashTotal(month, visible);
  const allShown = points.length === CASH_ENTITIES.length;
  return (
    <div className="max-w-xs rounded-lg border border-white/15 bg-[hsl(var(--popover)/0.96)] px-3 py-2 text-xs text-white shadow-xl backdrop-blur-xl">
      <p className="font-semibold">{month.label}</p>
      {month.isMonthToDate && <p className="mb-1 text-[10px] text-white/60">Month-to-date · most recent synced balance sheet</p>}
      <ul className="mt-1 space-y-0.5">
        {points.map((p) => {
          const entity = CASH_ENTITIES.find((e) => e.realmId === p.realmId)!;
          return (
            <li key={p.realmId} className="flex items-start justify-between gap-4">
              <span className="flex items-center gap-1.5 text-white/80">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: entity.color }} />
                {p.entityName}
              </span>
              {p.cash == null ? (
                <span className="text-right text-[hsl(var(--warning,38_92%_50%))]">{p.note}</span>
              ) : (
                <span className={cn('font-medium tabular-nums', p.cash < 0 && 'text-destructive')}>{formatCashFull(p.cash)}</span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-1.5 flex items-start justify-between gap-4 border-t border-white/15 pt-1.5 font-semibold">
        <span>{allShown ? 'Total' : `Total (${points.length} of ${CASH_ENTITIES.length} entities shown)`}</span>
        <span className={cn('tabular-nums', total.total != null && total.total < 0 && 'text-destructive')}>
          {total.total == null ? '—' : formatCashFull(total.total)}
        </span>
      </div>
      {total.total != null && total.missing.length > 0 && (
        <p className="mt-0.5 text-[10px] text-white/60">Partial: excludes {total.missing.join(', ')}</p>
      )}
    </div>
  );
}

/** Monthly Cash Balance by Entity: Total Bank Accounts on each stored QBO month-end Balance Sheet. */
export function MonthlyCashBalanceCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useLocalStorageState<CashView>(user?.id ? `${VIEW_KEY}:${user.id}` : null, 'bars');
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());

  const query = useQuery({
    queryKey: [QUERY_KEY, user?.id],
    queryFn: () => fetchCashBalanceSeries(supabase),
    enabled: !!user,
    staleTime: 60_000,
  });

  // Pulls today's balance sheet for every connected entity (a new stored copy;
  // nothing already stored is changed), then re-reads the chart.
  const sync = useMutation({
    mutationFn: async () => {
      const today = cashLocalDate(new Date());
      const res = await supabase.functions.invoke('quickbooks-sync', {
        body: { syncType: 'balance_sheet', start_date: today, end_date: today },
      });
      if (res.error) throw res.error;
      return res.data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [QUERY_KEY] }),
    onError: () => toast.error('QuickBooks sync failed. The chart still shows the last stored balance sheets.'),
  });

  const visible = useMemo(() => new Set(CASH_ENTITIES.filter((e) => !hidden.has(e.realmId)).map((e) => e.realmId)), [hidden]);
  const visibleEntities = CASH_ENTITIES.filter((e) => visible.has(e.realmId));
  const allShown = visibleEntities.length === CASH_ENTITIES.length;
  const totalName = allShown ? 'Total' : `Total (${visibleEntities.length} of ${CASH_ENTITIES.length} entities shown)`;

  const rows = useMemo<ChartRow[]>(() => (query.data?.months ?? []).map((month) => {
    const total = cashTotal(month, visible);
    const row: ChartRow = {
      month: month.month,
      tick: `${SHORT_MONTHS[Number(month.month.slice(5, 7)) - 1]} '${month.month.slice(2, 4)}${month.isMonthToDate ? ' MTD' : ''}`,
      source: month,
      total: total.total,
      completeTotal: total.missing.length ? null : total.total,
      labelY: 0,
      totalLabel: total.total == null ? '' : `${formatCashCompact(total.total)}${total.missing.length ? '*' : ''}`,
    };
    for (const point of month.points) {
      if (!visible.has(point.realmId)) continue;
      row[point.realmId] = point.cash;
      if (point.cash != null && point.cash > 0) row.labelY += point.cash;
    }
    return row;
  }), [query.data, visible]);

  const mtd = query.data?.months.find((m) => m.isMonthToDate);
  const hasData = !!query.data?.months.some((m) => m.points.some((p) => p.cash != null));
  const hasGaps = !!query.data?.months.some((m) => m.points.some((p) => p.cash == null));
  const lastSynced = query.data?.lastSyncedAt ? new Date(query.data.lastSyncedAt) : null;

  const toggleEntity = (realmId: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(realmId)) next.delete(realmId); else next.add(realmId);
      return next;
    });

  const axisTick = { fontSize: 10, fill: 'hsl(var(--muted-foreground))' };

  return (
    <Card className="glass-module" data-testid="cash-balance-card">
      <CardHeader className="pb-2 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <CardTitle className="text-sm font-medium">Monthly Cash Balance by Entity</CardTitle>
            <p className="text-xs text-muted-foreground">
              QuickBooks Balance Sheet · Total Bank Accounts at each month-end
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Chart view" className="inline-flex rounded-md border border-border p-0.5">
              {([['bars', 'Stacked bars'], ['lines', 'Lines']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                  className={cn(
                    'rounded px-2 py-1 text-[11px] font-medium transition-colors',
                    view === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[11px]" onClick={() => sync.mutate()} disabled={sync.isPending}>
              <RefreshCw className={cn('h-3 w-3', sync.isPending && 'animate-spin')} />
              {sync.isPending ? 'Syncing…' : 'Sync'}
            </Button>
            <span className="text-[10px] text-muted-foreground" data-testid="cash-balance-last-synced">
              Last synced: {lastSynced ? lastSynced.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1" role="group" aria-label="Entities shown">
          {CASH_ENTITIES.map((entity) => {
            const on = visible.has(entity.realmId);
            return (
              <button
                key={entity.realmId}
                type="button"
                aria-pressed={on}
                title={on ? `Hide ${entity.name}` : `Show ${entity.name}`}
                onClick={() => toggleEntity(entity.realmId)}
                className={cn('flex items-center gap-1.5 text-[11px] transition-opacity', on ? 'text-foreground' : 'text-muted-foreground line-through opacity-50')}
              >
                <span className="h-2.5 w-2.5 rounded-sm" style={{ background: entity.color }} />
                {entity.name}
              </button>
            );
          })}
          <span className="flex items-center gap-1.5 text-[11px] text-foreground" data-testid="cash-balance-total-name">
            {view === 'lines' && <span className="h-0.5 w-4 rounded bg-foreground" />}
            {totalName}
          </span>
          {mtd && (
            <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground" data-testid="cash-balance-mtd">
              <svg width="12" height="10" aria-hidden="true"><rect width="12" height="10" rx="2" fill="url(#cash-hatch-legend)" /></svg>
              {mtd.label} · month-to-date
            </span>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {query.isLoading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : query.isError ? (
          <div className="flex flex-col items-center justify-center py-12 text-destructive gap-2">
            <AlertCircle className="h-6 w-6" />
            <p className="text-sm">Something went wrong loading this widget</p>
          </div>
        ) : !hasData ? (
          <div className="flex items-center justify-center py-12 text-muted-foreground">
            <p className="text-sm">No QuickBooks balance sheets are stored yet</p>
          </div>
        ) : (
          <>
            {/* On narrow screens the chart keeps a readable width and scrolls sideways. */}
            <div className="overflow-x-auto">
            <div className="h-[340px] min-w-[760px]" role="group" aria-label="Monthly cash balance by entity chart">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} stackOffset="sign" margin={{ top: 18, right: 8, bottom: 36 }}>
                  <defs>
                    <pattern id="cash-hatch-legend" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                      <rect width="5" height="5" fill="hsl(var(--muted-foreground))" opacity="0.25" />
                      <rect width="2" height="5" fill="hsl(var(--muted-foreground))" opacity="0.8" />
                    </pattern>
                    {CASH_ENTITIES.map((entity) => (
                      <pattern key={entity.realmId} id={`cash-hatch-${entity.realmId}`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                        <rect width="5" height="5" fill={entity.color} opacity="0.25" />
                        <rect width="2" height="5" fill={entity.color} opacity="0.8" />
                      </pattern>
                    ))}
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/40" />
                  <XAxis dataKey="tick" tick={axisTick} angle={-45} textAnchor="end" height={48} interval={0} />
                  <YAxis tickFormatter={formatCashCompact} tick={axisTick} width={56} />
                  <ReferenceLine y={0} stroke="hsl(var(--border))" />
                  <Tooltip content={<CashTooltip visible={visible} />} cursor={{ fill: 'hsl(var(--muted) / 0.25)' }} />
                  {view === 'bars' && visibleEntities.map((entity) => (
                    <Bar key={entity.realmId} dataKey={entity.realmId} name={entity.name} stackId="cash" fill={entity.color} isAnimationActive={false}>
                      {rows.map((row) => (
                        <Cell
                          key={row.month}
                          fill={row.source.isMonthToDate ? `url(#cash-hatch-${entity.realmId})` : entity.color}
                          stroke={row.source.isMonthToDate ? entity.color : undefined}
                          strokeDasharray={row.source.isMonthToDate ? '3 2' : undefined}
                        />
                      ))}
                    </Bar>
                  ))}
                  {view === 'bars' && (
                    // Invisible anchor at the top of each stack that carries the total label.
                    <Line dataKey="labelY" stroke="none" dot={false} activeDot={false} isAnimationActive={false} legendType="none">
                      <LabelList dataKey="totalLabel" position="top" offset={6} style={{ fontSize: 9, fill: 'hsl(var(--foreground))' }} />
                    </Line>
                  )}
                  {view === 'lines' && visibleEntities.map((entity) => (
                    <Line
                      key={entity.realmId}
                      type="linear"
                      dataKey={entity.realmId}
                      name={entity.name}
                      stroke={entity.color}
                      strokeWidth={1.5}
                      connectNulls={false}
                      isAnimationActive={false}
                      dot={(props: DotProps) => {
                        const { cx, cy, payload, index } = props;
                        if (cx == null || cy == null) return <g key={index} />;
                        const open = payload?.source?.isMonthToDate;
                        return <circle key={index} cx={cx} cy={cy} r={open ? 4 : 2} fill={open ? 'hsl(var(--background))' : entity.color} stroke={entity.color} strokeWidth={open ? 1.5 : 0} strokeDasharray={open ? '2 1.5' : undefined} />;
                      }}
                    />
                  ))}
                  {view === 'lines' && visibleEntities.length > 0 && (
                    <Line
                      type="linear"
                      dataKey="completeTotal"
                      name={totalName}
                      stroke="hsl(var(--foreground))"
                      strokeWidth={3}
                      connectNulls={false}
                      isAnimationActive={false}
                      dot={(props: DotProps) => {
                        const { cx, cy, payload, index } = props;
                        if (cx == null || cy == null) return <g key={index} />;
                        const open = payload?.source?.isMonthToDate;
                        return <circle key={index} cx={cx} cy={cy} r={open ? 5 : 2.5} fill={open ? 'hsl(var(--background))' : 'hsl(var(--foreground))'} stroke="hsl(var(--foreground))" strokeWidth={open ? 2 : 0} />;
                      }}
                    />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            </div>
            {hasGaps && (
              <p className="mt-1 text-[10px] text-muted-foreground">
                Gaps mean no QBO balance sheet is stored for that month-end; nothing is estimated or carried forward.
                {view === 'bars' ? ' A total marked * leaves out the missing entities.' : ' The Total line breaks where an entity is missing.'}
              </p>
            )}
            <table className="sr-only" data-testid="cash-balance-table">
              <caption>Monthly cash balance by entity</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  {visibleEntities.map((e) => <th key={e.realmId} scope="col">{e.name}</th>)}
                  <th scope="col">{totalName}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.month} data-month={row.month}>
                    <th scope="row">{row.source.label}</th>
                    {visibleEntities.map((e) => {
                      const point = row.source.points.find((p) => p.realmId === e.realmId)!;
                      return <td key={e.realmId} data-realm={e.realmId}>{point.cash == null ? point.note : formatCashFull(point.cash)}</td>;
                    })}
                    <td data-total="true">{row.total == null ? '—' : formatCashFull(row.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </CardContent>
    </Card>
  );
}
