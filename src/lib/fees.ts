/**
 * Centralized deal fee math.
 *
 * Definition (project-wide):
 *   Total Fee = Deal Value × Success Fee %
 *
 * Success Fee % storage is normalized: a value > 1 is treated as a whole
 * percent (e.g. 5 → 0.05); a value in (0, 1] is treated as already-decimal
 * (e.g. 0.05 stays 0.05). 0 / null / NaN → 0.
 */
export function normalizeSuccessFeePercent(pct: number | null | undefined): number {
  const n = Number(pct);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1 ? n / 100 : n;
}

export function computeTotalFee(
  dealValue: number | null | undefined,
  successFeePercent: number | null | undefined,
): number {
  const v = Number(dealValue);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return v * normalizeSuccessFeePercent(successFeePercent);
}

/**
 * Closing Fee (cash collected at close) =
 *   max(0, computeTotalFee(value, sf%) − milestone_fee)
 *
 * Milestones are advance payments credited against the Success Fee, so they
 * reduce what's owed at closing. Retainers are recurring revenue tracked as
 * their own cash-in series and are NOT deducted here.
 */
export function computeClosingFee(
  dealValue: number | null | undefined,
  successFeePercent: number | null | undefined,
  milestoneFee: number | null | undefined,
): number {
  const total = computeTotalFee(dealValue, successFeePercent);
  const m = Number(milestoneFee);
  const milestone = Number.isFinite(m) && m > 0 ? m : 0;
  return Math.max(0, total - milestone);
}

/* ── Distressed Debt ───────────────────────────────────────────────────────
 * Our Fee is charged on the expected sale price (else the lender's credit
 * bid), never on Total Claim (`value`). With neither set the fee is unknown
 * ("TBD") and the deal stays out of fee totals. The database `total_fee`
 * generated column applies the same rule.
 */
export const FEE_TBD_LABEL = 'TBD';

type FeeBasisDeal = {
  deal_class?: string | null; dealClass?: string | null;
  value?: number | string | null;
  dd_expected_price?: number | string | null; ddExpectedPrice?: number | null;
  dd_credit_bid?: number | string | null; ddCreditBid?: number | null;
};

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export function isDistressedDeal(d: FeeBasisDeal | null | undefined): boolean {
  return (d?.deal_class ?? d?.dealClass) === 'distressed';
}

/** Expected Price, else Lender Credit Bid, else null. */
export function distressedFeeBasis(expectedPrice: unknown, creditBid: unknown): number | null {
  return numOrNull(expectedPrice) ?? numOrNull(creditBid);
}

/**
 * The amount a deal's success fee is charged on: the deal value, except on
 * Distressed Debt deals, where it is the expected price / credit bid or null
 * (fee not known yet). Accepts database rows and Deal objects.
 */
export function feeBasisValue(d: FeeBasisDeal | null | undefined): number | null {
  if (!d) return null;
  if (isDistressedDeal(d)) return distressedFeeBasis(d.dd_expected_price ?? d.ddExpectedPrice, d.dd_credit_bid ?? d.ddCreditBid);
  return numOrNull(d.value) ?? 0;
}

/** Distressed Debt expected fee = Our Fee % (percentage points) × expected price / credit bid; null = TBD. */
export function distressedExpectedFee(feePercent: unknown, expectedPrice: unknown, creditBid: unknown): number | null {
  const basis = distressedFeeBasis(expectedPrice, creditBid);
  const pct = numOrNull(feePercent);
  if (basis === null || pct === null) return null;
  return (basis * pct) / 100;
}
