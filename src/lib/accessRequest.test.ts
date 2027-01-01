import { describe, expect, it } from 'vitest';
import { needsAccessNotice } from './accessRequest';

const now = Date.parse('2027-01-10T12:00:00Z');
const account = (confirmed: string, extra: Record<string, unknown> = {}) => ({
  created_at: '2026-01-01T00:00:00Z',
  email_confirmed_at: confirmed,
  user_metadata: extra,
});

describe('telling admins about a new account', () => {
  it('still tells them when the person confirms long after signing up', () => {
    expect(needsAccessNotice(account('2027-01-10T11:00:00Z'), now)).toBe(true);
  });
  it('still tells them on a later first login, if the link was opened for the person', () => {
    expect(needsAccessNotice(account('2027-01-08T12:00:00Z'), now)).toBe(true);
  });
  it('tells them once only', () => {
    expect(needsAccessNotice(account('2027-01-10T11:00:00Z', { access_requested: true }), now)).toBe(false);
  });
  it('leaves long-standing accounts alone', () => {
    expect(needsAccessNotice(account('2026-08-20T20:32:00Z'), now)).toBe(false);
  });
});
