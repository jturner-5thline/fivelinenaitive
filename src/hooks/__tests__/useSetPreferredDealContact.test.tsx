import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSetPreferredDealContact } from '../useDealClientContacts';

const h = vi.hoisted(() => ({ db: null as any, error: vi.fn() }));

vi.mock('@/integrations/supabase/client', async () => {
  const { createFakeDb } = await import('@/test/fakeDb');
  h.db = createFakeDb();
  return { supabase: h.db.client };
});
vi.mock('sonner', () => ({ toast: { error: h.error } }));

const roles = () =>
  Object.fromEntries(h.db.tables.contact_deals.map((r: any) => [`${r.deal_id}:${r.contact_id}`, r.role]));

const star = async (contactId: string) => {
  const client = new QueryClient();
  const { result } = renderHook(() => useSetPreferredDealContact(), {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
  await act(async () => {
    await result.current.mutateAsync({ dealId: 'deal-1', contactId }).catch(() => {});
  });
};

const before = {
  'deal-1:old': 'Primary', 'deal-1:stake': 'stakeholder', 'deal-1:aff': 'affiliated',
  'deal-1:cfo': 'Client – CFO', 'deal-1:new': 'stakeholder', 'deal-2:other': 'primary',
};

beforeEach(() => {
  h.db.reset();
  h.error.mockClear();
  h.db.tables.contact_deals = Object.entries(before).map(([key, role]) => {
    const [deal_id, contact_id] = key.split(':');
    return { deal_id, contact_id, role };
  });
});

describe('Starring a client contact', () => {
  it('clears only the old primary on that deal', async () => {
    await star('new');
    expect(roles()).toEqual({ ...before, 'deal-1:old': null, 'deal-1:new': 'primary' });
    expect(h.error).not.toHaveBeenCalled();
  });

  it('keeps the old primary and shows the error when setting the new one fails', async () => {
    h.db.failNext('contact_deals', 'update');
    await star('new');
    expect(roles()).toEqual(before);
    expect(h.error).toHaveBeenCalledWith('update failed');
  });

  it('puts things back when clearing the old primary fails', async () => {
    h.db.failNext('contact_deals', 'update', 1);
    await star('new');
    expect(roles()).toEqual(before);
    expect(h.error).toHaveBeenCalledWith('update failed');
  });
});
