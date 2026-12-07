import { describe, expect, it } from 'vitest';
import { isChannelPartnerSource, lastContactLabel, nextCheckInLabel } from './channelPartnerDisplay';

describe('next check-in label', () => {
  const now = new Date(2026, 11, 6, 18, 0);
  it('shows a blank when the partner has no open task with a due date', () => {
    expect(nextCheckInLabel(null, now)).toEqual({ text: '—', overdue: false });
  });
  it('marks a past date as overdue', () => {
    expect(nextCheckInLabel('2026-12-01', now)).toEqual({ text: 'Overdue · Dec 1, 2026', overdue: true });
  });
  it('does not mark today or a future date as overdue', () => {
    expect(nextCheckInLabel('2026-12-06', now)).toEqual({ text: 'Dec 6, 2026', overdue: false });
    expect(nextCheckInLabel('2026-12-12', now)).toEqual({ text: 'Dec 12, 2026', overdue: false });
  });
});

describe('channel partner source and last contact', () => {
  it('recognises the Channel Partner source regardless of case or spacing', () => {
    expect(isChannelPartnerSource(' channel partner ')).toBe(true);
    expect(isChannelPartnerSource('Referral')).toBe(false);
    expect(isChannelPartnerSource(undefined)).toBe(false);
  });
  it('shows a blank without a contact date', () => {
    expect(lastContactLabel(null)).toBe('—');
    expect(lastContactLabel('2026-11-19T15:43:38Z')).toMatch(/^Nov 19, 2026$/);
  });
});
