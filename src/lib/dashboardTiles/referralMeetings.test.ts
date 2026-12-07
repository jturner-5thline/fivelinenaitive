import { describe, expect, it } from 'vitest';
import { filterReferralMeetings, type MeetingRow, type ReferralMeetingFilterContext } from './referralMeetings';
const ctx: ReferralMeetingFilterContext = {
  dealNames: ['microvi', 'distressed client', 'development client'], clientDomains: new Set(['client.co']),
  lenderEmails: new Set(['lender@gmail.com']), lenderNames: ['lago', 'sg credit'], lenderDomains: new Set(['lender.co']), lenderContactIds: new Set(['lender-person']),
};
const meeting = (patch: Partial<MeetingRow> = {}): MeetingRow => ({
  id: 'm1', title: 'Catch up', started_at: '2026-11-01', matched_contact_id: null, matched_crm_company_id: null,
  attendee_domains: ['referrer.co', '5thline.co'], attendees: [{ email: 'person@referrer.co' }], ...patch,
});
describe('referral meeting classification', () => {
  it.each([
    { attendee_domains: ['lender.co', '5thline.co'] }, { title: 'LAGO catch up' },
    { matched_contact_id: 'lender-person' }, { attendees: [{ email: 'lender@gmail.com' }] }, { organizer_email: 'lender@lender.co' },
  ])('includes non-deal lender calls identified by %j', (patch) => {
    expect(filterReferralMeetings([meeting(patch)], ctx)[0].call_type).toBe('lender_bd');
  });
  it.each(['Deal discussion', 'DEALS', 'deal-flow', '<p>Discuss deals</p>', 'Microvi', 'Distressed Client', 'Development Client'])('excludes lender description mentioning %s', (description) => {
    expect(filterReferralMeetings([meeting({ title: 'LAGO check in', description })], ctx)).toEqual([]);
  });
  it.each(['deal', 'deals'])('excludes lender title or notes with %s', (word) => {
    expect(filterReferralMeetings([meeting({ title: `LAGO ${word}` })], ctx)).toEqual([]);
    expect(filterReferralMeetings([meeting({ title: 'LAGO', notes: word })], ctx)).toEqual([]);
  });
  it('does not match deal within unrelated words or inspect transcripts', () => {
    const result = filterReferralMeetings([meeting({ title: 'LAGO', description: 'Ideal relationship', transcript: 'deal' })], ctx);
    expect(result).toHaveLength(1);
  });
  it('does not classify an unrelated personal email as a lender', () => {
    expect(filterReferralMeetings([meeting({ attendee_domains: ['gmail.com'], attendees: [{email: 'referrer@gmail.com'}] })], ctx)[0].call_type).toBe('bd');
  });
  it('keeps ordinary BD calls distinct and counts a lender call only once', () => {
    const result = filterReferralMeetings([meeting(), meeting({ id: 'lender', title: 'LAGO', matched_contact_id: 'lender-person', attendee_domains: ['lender.co'] })], ctx);
    expect(result.map((m) => m.call_type)).toEqual(['bd', 'lender_bd']);
    expect(result).toHaveLength(2);
  });
  it.each([
    { title: 'Block' }, { title: 'Blocked' }, { title: 'Microvi catch up' }, { title: 'Acme <> 5th Line' },
    { attendee_domains: ['5thline.co'] }, { attendee_domains: [], attendees: [] }, { attendee_domains: ['client.co'] },
  ])('preserves other exclusion rules %j', (patch) => {
    expect(filterReferralMeetings([meeting(patch)], ctx)).toEqual([]);
  });
});
