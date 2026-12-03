import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import {
  isLenderTermsOrLater,
  loadTermsConversion,
  summarizeTermsConversion,
  termsConversionTtmWindow,
  type TermsConversionDealRow,
  type TermsConversionPerDeal,
} from '@/lib/dashboardTiles/termsConversion';

// Calculation lives in src/lib/dashboardTiles/termsConversion.ts, shared with
// the MCP get_dashboard_tile_values tool so both always report the same value.
export { isLenderTermsOrLater };
export type { TermsConversionDealRow };

const ACTIVE_PIPELINE_ID = 'b78ad452-b489-4c89-8a91-789347c05f79';

export interface TermsConversionRateResult {
  /** Funding sources that reached Term Sheets or later. */
  numerator: number;
  /** Total funding sources added across qualifying deals. */
  denominator: number;
  rate: number | null;
  /** Formatted percentage, or '—'. */
  value: string;
  dealCount: number;
  dealRates: TermsConversionPerDeal[];
  eligibleDealCount: number;
  excludedDealCount: number;
  /** Average funding sources at Term Sheets or later per deal with in-scope lenders. */
  avgTermSheetsPerDeal: number | null;
  /** Formatted average, or '—'. */
  avgValue: string;
  numeratorDeals: TermsConversionDealRow[];
  denominatorDeals: TermsConversionDealRow[];
  /** Human-readable label of the trailing-12-month window the cohort was built from. */
  periodLabel: string;
  isLoading: boolean;
}

export interface TermsConversionPeriod {
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD (inclusive) */
  endDate: string;
  label?: string;
}

/**
 * Terms Conversion Rate.
 *
 * Cohort = every Active Pipeline deal that entered "Submitted to Lenders" or
 * "Lenders in Review" in the trailing 12 months ending at the selected
 * period's end month (capped at the current month). Rate = the equal-weight mean of per-deal terms-or-later ratios,
 * excluding deals with no in-scope funding sources.
 */
export function useTermsConversionRate(period?: TermsConversionPeriod | null): TermsConversionRateResult {
  const { user } = useAuth();

  // Only the period's end matters: it anchors the trailing-12-month window.
  const ttm = useMemo(() => {
    const n = new Date();
    return termsConversionTtmWindow(period?.endDate, new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())));
  }, [period?.endDate]);
  const startIso = useMemo(() => new Date(ttm.startDate + 'T00:00:00').toISOString(), [ttm.startDate]);
  const endIso = useMemo(() => new Date(ttm.endDate + 'T23:59:59').toISOString(), [ttm.endDate]);
  const periodLabel = ttm.label;

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['terms-conversion-rate-by-deal', ACTIVE_PIPELINE_ID, startIso, endIso],
    queryFn: () => loadTermsConversion(supabase, startIso, endIso, true),
    enabled: !!user,
    staleTime: 60_000,
  });

  return useMemo(() => {
    const loading = isLoading || isFetching;
    const numerator = data?.numerator ?? 0;
    const denominator = data?.denominator ?? 0;
    const dealCount = data?.dealCount ?? 0;
    const dealRates = data?.dealRates ?? [];
    const { rate, value, eligibleDealCount, excludedDealCount, avgTermSheetsPerDeal: avg, avgValue } = summarizeTermsConversion({ numerator, denominator, dealCount, dealRates });
    return {
      numerator,
      denominator,
      rate,
      value,
      dealCount,
      dealRates,
      eligibleDealCount,
      excludedDealCount,
      avgTermSheetsPerDeal: avg,
      avgValue,
      numeratorDeals: data?.numeratorDeals ?? [],
      denominatorDeals: data?.denominatorDeals ?? [],
      periodLabel,
      isLoading: loading,
    };
  }, [data, isLoading, isFetching, periodLabel]);

}
