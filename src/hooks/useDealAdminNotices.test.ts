import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));

import { countUnreadDealAdminNotices } from './useDealAdminNotices';

describe('Deal Admin reminders in the Today badge', () => {
  it('counts only unread reminders', () => {
    expect(countUnreadDealAdminNotices([{ read_at: null }, { read_at: '2026-12-16T13:00:00Z' }, { read_at: null }])).toBe(2);
    expect(countUnreadDealAdminNotices([])).toBe(0);
  });
});
