import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { addDays, format } from 'date-fns';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarPanel } from './CalendarPanel';

const h = vi.hoisted(() => ({ db: null as any, user: { id: 'user-1' } }));

vi.mock('@/integrations/supabase/client', async () => {
  const { createFakeDb } = await import('@/test/fakeDb');
  h.db = createFakeDb();
  return { supabase: h.db.client };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/hooks/useDealMilestones', () => ({ useDealMilestones: () => ({ milestones: [] }) }));
vi.mock('@/hooks/useDealTeamCalendarEvents', () => ({ useDealTeamCalendarEvents: () => ({ data: [] }) }));

const date = format(addDays(new Date(), 14), 'yyyy-MM-dd');

beforeEach(() => {
  window.localStorage.clear();
  h.db.reset();
  h.db.tables.deal_calendar_items = [{
    id: 'item-1', deal_id: 'deal-1', title: 'Board meeting', date, time: '14:30:00',
    notes: 'Bring the model', type: 'meeting', created_by: 'user-2', updated_at: h.db.stamp(),
  }];
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CalendarPanel listOnly deal={{ id: 'deal-1', name: 'Acme' } as any} />
    </QueryClientProvider>,
  );
});
afterEach(cleanup);

describe('Calendar item edit', () => {
  it('sends only the title and date, keeping time, notes and type', async () => {
    fireEvent.click(await screen.findByRole('button', { name: 'Edit item' }));
    fireEvent.change(screen.getByPlaceholderText('Title'), { target: { value: 'Board call' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(h.db.writes).toHaveLength(1));
    expect(h.db.writes[0].values).toEqual({ title: 'Board call', date });
    expect(h.db.tables.deal_calendar_items[0]).toMatchObject({
      time: '14:30:00', notes: 'Bring the model', type: 'meeting', created_by: 'user-2',
    });
  });
});
