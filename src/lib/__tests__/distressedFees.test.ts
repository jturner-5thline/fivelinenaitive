import { describe, it, expect } from 'vitest';
import { distressedExpectedFee, distressedFeeBasis, feeBasisValue, computeClosingFee } from '@/lib/fees';
import { computeDealHoursFees, rollupHoursFees } from '@/lib/mcp/dealHoursFees';

const hours = { retainer_fee: 0, milestone_fee: 0, pre_signing_hours: 10, post_signing_hours: 0, success_fee_minimum: null };

describe('Distressed Debt expected fee', () => {
  it('is Our Fee × Expected Price', () => {
    expect(distressedExpectedFee(3, 4_000_000, 2_500_000)).toBe(120_000);
  });
  it('falls back to the Lender Credit Bid when there is no Expected Price', () => {
    expect(distressedFeeBasis(null, 2_500_000)).toBe(2_500_000);
    expect(distressedExpectedFee(3, null, 2_500_000)).toBe(75_000);
  });
  it('is not known (TBD) when both are empty, whatever the Total Claim is', () => {
    expect(distressedExpectedFee(3, null, null)).toBeNull();
    expect(feeBasisValue({ deal_class: 'distressed', value: 10_000_000, dd_expected_price: null, dd_credit_bid: null })).toBeNull();
    expect(feeBasisValue({ dealClass: 'distressed', value: 10_000_000 })).toBeNull();
  });
  it('never uses the deal value on a Distressed Debt deal', () => {
    expect(feeBasisValue({ deal_class: 'distressed', value: 10_000_000, dd_expected_price: 4_000_000 })).toBe(4_000_000);
    expect(feeBasisValue({ dealClass: 'distressed', value: 10_000_000, ddCreditBid: 1_000_000 })).toBe(1_000_000);
    expect(computeClosingFee(feeBasisValue({ deal_class: 'distressed', value: 10_000_000 }), 3, 0)).toBe(0);
  });
  it('leaves every other deal on its deal value', () => {
    expect(feeBasisValue({ deal_class: 'standard', value: 10_000_000, dd_expected_price: 1 })).toBe(10_000_000);
    expect(feeBasisValue({ value: '2500000' })).toBe(2_500_000);
  });
});

describe('Hours & Fees for Distressed Debt deals (connector)', () => {
  it('uses the expected price and stays out of totals when it is not known', () => {
    const priced = computeDealHoursFees({ ...hours, deal_class: 'distressed', value: 10_000_000, total_fee: null, success_fee_percent: 3, dd_expected_price: 4_000_000 });
    expect(priced.total_fee).toBe(120_000);
    expect(priced.expected_fee_tbd).toBe(false);
    const tbd = computeDealHoursFees({ ...hours, deal_class: 'distressed', value: 10_000_000, total_fee: null, success_fee_percent: 3 });
    expect(tbd.total_fee).toBe(0);
    expect(tbd.expected_fee_tbd).toBe(true);
    expect(tbd.revenue_per_hour).toBeNull();
    expect(rollupHoursFees([priced, tbd]).total_fee).toBe(120_000);
  });
  it('keeps the standard calculation for other deals', () => {
    const std = computeDealHoursFees({ ...hours, deal_class: 'standard', value: 10_000_000, total_fee: 200_000, success_fee_percent: 2 });
    expect(std.total_fee).toBe(200_000);
    expect(std.expected_fee_tbd).toBe(false);
  });
});
