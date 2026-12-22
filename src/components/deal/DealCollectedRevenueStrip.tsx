import type React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useFeatureAccess } from '@/hooks/useFeatureFlags';
import { useCompanyFeesVisibility } from '@/hooks/useCompanyFeesVisibility';
import {
  COLLECTED_REVENUE_FLAG,
  INVOICE_LINK_REVIEW_PATH,
  collectedPerHour,
  dealCollectionBreakdown,
  type CollectionSegmentKey,
  type DealCollectedRow,
} from '@/lib/collectedRevenue';

interface Props {
  dealId: string;
  totalFee: number;
  feeTbd: boolean;
  totalHours: number;
}

const fmtMoney = (n: number) => `$${Math.round(n).toLocaleString()}`;

const SEGMENT_LABEL: Record<CollectionSegmentKey, string> = {
  collected: 'Collected',
  writtenOff: 'Written off',
  outstanding: 'Outstanding',
  overdue: 'Overdue',
  notYetInvoiced: 'Not yet invoiced',
};
// Design tokens applied inline so every segment paints regardless of generated utility classes.
const SEGMENT_STYLE: Record<CollectionSegmentKey, React.CSSProperties> = {
  collected: { backgroundColor: 'hsl(var(--primary))' },
  writtenOff: { backgroundColor: 'hsl(var(--muted-foreground))' },
  outstanding: { backgroundColor: 'hsl(var(--chart-2))' },
  overdue: { backgroundColor: 'hsl(var(--warning))' },
  notYetInvoiced: { border: '1px dashed hsl(var(--muted-foreground) / 0.6)', backgroundColor: 'transparent', boxSizing: 'border-box' },
};

/**
 * Flag-gated (5th Line) strip at the top of the Hours & Fees pop-up:
 * Revenue / Hour next to Collected / Hour, plus the fee collection picture.
 * Mounted only while the pop-up is open; renders and fetches nothing when the flag is off.
 */
export function DealCollectedRevenueStrip({ dealId, totalFee, feeTbd, totalHours }: Props) {
  const { hasAccess } = useFeatureAccess(COLLECTED_REVENUE_FLAG, 'staging');
  const fees = useCompanyFeesVisibility();
  const feesHidden = !fees.retainerEnabled && !fees.milestoneEnabled;
  const showCollected = !!hasAccess && !feesHidden;

  const { data } = useQuery({
    queryKey: ['deal-collected-revenue', dealId],
    enabled: showCollected,
    staleTime: 60_000,
    queryFn: async () => {
      const [rowRes, pendingRes] = await Promise.all([
        supabase
          .from('deal_collected_revenue_v')
          .select('invoice_count, invoiced, collected, written_off_or_credited, outstanding, overdue')
          .eq('deal_id', dealId)
          .maybeSingle(),
        supabase
          .from('invoice_deal_links')
          .select('id', { count: 'exact', head: true })
          .eq('suggested_deal_id', dealId)
          .eq('status', 'suggested'),
      ]);
      if (rowRes.error) throw rowRes.error;
      if (pendingRes.error) throw pendingRes.error;
      return { row: (rowRes.data ?? null) as DealCollectedRow | null, pending: pendingRes.count ?? 0 };
    },
  });

  if (!hasAccess) return null;

  const row = data?.row ?? null;
  const pending = data?.pending ?? 0;
  const rateUnavailable = totalHours === 0 || feeTbd;
  const revPerHour = rateUnavailable
    ? '-'
    : `$${(totalFee / totalHours).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  const perHour = rateUnavailable ? null : collectedPerHour(row, totalHours);
  const hasLinks = !!row && Number(row.invoice_count) > 0;
  const breakdown = showCollected && hasLinks && !feeTbd && totalFee > 0 ? dealCollectionBreakdown(totalFee, row) : null;

  return (
    <div className="space-y-2" data-testid="deal-collected-strip">
      <div className={showCollected ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-1 gap-3'}>
        <div className="rounded-md border border-border/50 bg-muted/10 p-3">
          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Revenue / Hour</p>
          <p className="mt-1 text-xl font-semibold tabular-nums text-foreground" data-testid="strip-revenue-per-hour">{revPerHour}</p>
        </div>
        {showCollected && (
          <div className="rounded-md border border-border/50 bg-muted/10 p-3">
            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Collected / Hour</p>
            <p className="mt-1 text-xl font-semibold tabular-nums text-foreground" data-testid="strip-collected-per-hour">
              {perHour !== null ? fmtMoney(perHour) : '-'}
            </p>
            {pending > 0 && (
              <Link to={INVOICE_LINK_REVIEW_PATH} className="mt-1 inline-block text-[11px] text-primary underline-offset-2 hover:underline">
                {pending} invoice{pending !== 1 ? 's' : ''} awaiting link confirmation
              </Link>
            )}
          </div>
        )}
      </div>
      {breakdown && (
        <div className="space-y-1.5">
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {Math.round(breakdown.pctOfFeeCollected ?? 0)}% of fee collected · {fmtMoney(breakdown.outstanding)} outstanding ({fmtMoney(breakdown.overdue)} overdue) · {fmtMoney(breakdown.notYetInvoiced)} not yet invoiced
            {breakdown.exceedsFee && <span> · invoiced exceeds fee</span>}
          </p>
          <div
            role="img"
            aria-label={breakdown.segments.map((s) => `${SEGMENT_LABEL[s.key]} ${fmtMoney(s.amount)}`).join(', ')}
            className="flex h-1.5 w-full overflow-hidden rounded-full"
          >
            {breakdown.segments.filter((s) => s.amount > 0).map((s) => (
              <div
                key={s.key}
                data-segment={s.key}
                title={`${SEGMENT_LABEL[s.key]}: ${fmtMoney(s.amount)}`}
                style={{ ...SEGMENT_STYLE[s.key], width: `${s.widthPct}%` }}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
