import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTOR, DEAL_ID, FIFTH_LINE, OWNER, OWNER_CASES, followUpDb } from '@/test/followUpDb';

const holder = vi.hoisted(() => ({ db: null as unknown as { from: (table: string) => unknown } }));
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (table: string) => holder.db.from(table) } }));
vi.mock('@/lib/asana/syncTaskAfterCreate', () => ({ syncTaskAfterCreate: vi.fn(async () => ({ ok: true })) }));
import { syncTaskAfterCreate } from '@/lib/asana/syncTaskAfterCreate';
import { applyLifecycleFollowUp } from '../lifecycleFollowUp';
import type { LifecycleFollowUpParams } from '../lifecycleFollowUpCore';

let db: ReturnType<typeof followUpDb>;
const change = (previousStatus: string | null, nextStatus: string | null, more: Partial<LifecycleFollowUpParams> = {}) =>
  applyLifecycleFollowUp({
    dealId: DEAL_ID, dealName: 'Acme', dealOwner: 'Paz Piña', currentUserId: ACTOR, companyId: FIFTH_LINE,
    previousStatus, nextStatus, previousPipelineId: 'p1', nextPipelineId: 'p1', ...more,
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date('2027-01-01T12:00:00Z'), toFake: ['Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  db = followUpDb();
  holder.db = db;
});
afterEach(() => vi.useRealTimers());

describe('app: follow-up task on On Hold / Archived', () => {
  it.each(OWNER_CASES)('creates one task when the owner is %s', async (_label, dealOwner, assignee, matched) => {
    const outcome = await change('on-track', 'on-hold', { dealOwner });
    expect(db.followUps()).toEqual([expect.objectContaining({
      title: 'Follow Up on Acme', assigned_to: assignee, assigned_by: ACTOR, due_date: '2027-01-31', deal_id: DEAL_ID, company_id: FIFTH_LINE,
    })]);
    expect(outcome).toMatchObject({ action: 'created', ownerMatched: matched });
    expect(syncTaskAfterCreate).toHaveBeenCalledWith(expect.objectContaining({ assignedTo: assignee, dueDate: '2027-01-31' }));
  });

  it('keeps one open follow-up across repeat changes, with its due date, while clearing other tasks', async () => {
    db.tables.tasks.push({ id: 'other', deal_id: DEAL_ID, title: 'Send NDA', status: 'not_started', due_date: '2027-02-01', archived_at: null });
    await change('on-track', 'on-hold');
    expect(await change('on-hold', 'on-hold')).toBeNull();
    await change('on-hold', 'on-track');
    expect(await change('on-track', 'on-hold')).toMatchObject({ action: 'updated' });
    expect(await change('on-hold', 'archived')).toMatchObject({ action: 'updated' });
    expect(db.followUps()).toHaveLength(1);
    expect(db.followUps()[0].due_date).toBe('2027-03-02');
    expect(db.tables.tasks.find((t) => t.id === 'other')?.due_date).toBeNull();
    expect(syncTaskAfterCreate).toHaveBeenCalledTimes(1);
  });

  it('still recognises the open follow-up after the deal is renamed, and does not take it from its holder', async () => {
    await change('on-track', 'on-hold');
    await change('on-hold', 'archived', { dealName: 'Acme Holdings', dealOwner: null });
    expect(db.followUps()).toHaveLength(1);
    expect(db.followUps()[0].assigned_to).toBe(OWNER);
  });

  it('creates a new one once the earlier follow-up is completed', async () => {
    await change('on-track', 'on-hold');
    db.followUps()[0].status = 'complete';
    await change('on-track', 'on-hold');
    expect(db.followUps()).toHaveLength(2);
  });

  it('reports a task that could not be saved instead of failing or staying silent', async () => {
    db.failures.push({ table: 'tasks', op: 'insert', message: 'permission denied' });
    await expect(change('on-track', 'archived')).resolves.toEqual({ action: 'failed', error: 'permission denied' });
    expect(console.error).toHaveBeenCalled();
    expect(syncTaskAfterCreate).not.toHaveBeenCalled();
  });

  it('writes nothing when existing tasks cannot be read, so no duplicate is possible', async () => {
    db.failures.push({ table: 'tasks', op: 'select', message: 'timeout' });
    expect(await change('on-track', 'on-hold')).toMatchObject({ action: 'failed' });
    expect(db.tables.tasks).toHaveLength(0);
  });

  it('does nothing for another company', async () => {
    expect(await change('on-track', 'on-hold', { companyId: 'someone-else' })).toBeNull();
    expect(db.tables.tasks).toHaveLength(0);
  });
});
