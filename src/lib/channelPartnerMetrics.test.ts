import { describe, expect, it } from 'vitest';
import { computeChannelPartnerMetrics, isTestDealName, partnerMetricWindows, partnersInStageDuring, subtractMonthsUtc } from './channelPartnerMetrics';

const ev = (channel_partner_id: string, to_stage: string, occurred_at: string) => ({ channel_partner_id, to_stage, occurred_at });

describe('channel partner trend windows', () => {
  it('uses the trailing 3 months ending on the as-of day and the 3 months before', () => {
    expect(partnerMetricWindows('2026-12-06')).toEqual({
      trailing: { start: '2026-09-07T00:00:00.000Z', end: '2026-12-07T00:00:00.000Z' },
      prior: { start: '2026-06-07T00:00:00.000Z', end: '2026-09-07T00:00:00.000Z' },
    });
  });
  it('clamps to the end of a shorter month', () => {
    expect(subtractMonthsUtc(new Date('2026-05-31T00:00:00Z'), 3).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });
  it('rejects a non-date', () => {
    expect(() => partnerMetricWindows('next week')).toThrow();
  });
});

describe('partners in a stage during a window', () => {
  const w = { start: '2026-09-07T00:00:00.000Z', end: '2026-12-07T00:00:00.000Z' };
  it('counts a partner that entered Trial before the window and is still there', () => {
    expect(partnersInStageDuring([ev('a', 'prospect', '2026-01-01T00:00:00Z'), ev('a', 'trial', '2026-03-01T00:00:00Z')], 'trial', w)).toEqual(['a']);
  });
  it('counts a partner that passed through Trial inside the window', () => {
    const events = [ev('a', 'trial', '2026-10-01T00:00:00Z'), ev('a', 'engaged', '2026-10-15T00:00:00Z')];
    expect(partnersInStageDuring(events, 'trial', w)).toEqual(['a']);
    expect(partnersInStageDuring(events, 'engaged', w)).toEqual(['a']);
  });
  it('excludes a partner that left Trial before the window or entered after it', () => {
    expect(partnersInStageDuring([ev('a', 'trial', '2026-03-01T00:00:00Z'), ev('a', 'nurturing', '2026-06-01T00:00:00Z')], 'trial', w)).toEqual([]);
    expect(partnersInStageDuring([ev('b', 'trial', '2026-12-07T00:00:00Z')], 'trial', w)).toEqual([]);
  });
});

describe('channel partner metrics', () => {
  it('reports both windows and only counts partner-linked, non-test deals created in each', () => {
    const events = [ev('a', 'trial', '2026-07-01T00:00:00Z'), ev('a', 'engaged', '2026-10-01T00:00:00Z'), ev('b', 'trial', '2026-11-01T00:00:00Z')];
    const deals = [
      { id: '1', company: 'Acme', created_at: '2026-11-10T00:00:00Z', channel_partner_id: 'a' },
      { id: '2', company: 'Test Deal', created_at: '2026-11-11T00:00:00Z', channel_partner_id: 'a' },
      { id: '3', company: 'Beta', created_at: '2026-11-12T00:00:00Z', channel_partner_id: null },
      { id: '4', company: 'Gamma', created_at: '2026-08-01T00:00:00Z', channel_partner_id: 'b' },
    ];
    const m = computeChannelPartnerMetrics('2026-12-06', events, deals);
    expect(m.trailing_3_months.partners_in_trial).toBe(2);
    expect(m.trailing_3_months.partners_in_engaged).toBe(1);
    expect(m.trailing_3_months.deals.map((d) => d.id)).toEqual(['1']);
    expect(m.prior_3_months.partners_in_trial).toBe(1);
    expect(m.prior_3_months.partners_in_engaged).toBe(0);
    expect(m.prior_3_months.deals_created_with_partner).toBe(1);
  });
  it('treats sample and test deal names as excluded', () => {
    expect(isTestDealName("Test-Niki's Store")).toBe(true);
    expect(isTestDealName('Example Deal')).toBe(true);
    expect(isTestDealName('test anything')).toBe(true);
    expect(isTestDealName('Testament Partners')).toBe(false);
  });
});
