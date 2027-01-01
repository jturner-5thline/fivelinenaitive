import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DealMemoDialog } from '../DealMemoDialog';

const h = vi.hoisted(() => ({
  db: null as any,
  user: { id: 'user-1', email: 'a@b.co' },
  approvalSave: null as null | (() => Promise<void>),
  toast: vi.fn(),
  logChanges: vi.fn(async () => {}),
}));

vi.mock('@/integrations/supabase/client', async () => {
  const { createFakeDb } = await import('@/test/fakeDb');
  h.db = createFakeDb();
  return { supabase: h.db.client };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/hooks/use-toast', () => ({ toast: h.toast }));
vi.mock('@/hooks/useDealMemoNotification', () => ({
  useDealMemoNotification: () => ({ hasUnreadUpdates: false, markAsViewed: vi.fn() }),
}));
vi.mock('@/hooks/useDealMemoAuditLog', () => ({
  useDealMemoAuditLog: () => ({ entries: [], isLoading: false, logChanges: h.logChanges }),
}));
vi.mock('@/hooks/useDealMemoApproval', () => ({
  useDealMemoApproval: (_deal: string, _memo: string, options: { saveMemo: () => Promise<void> }) => {
    h.approvalSave = options.saveMemo;
    return { approvalInfo: { approvalState: 'not_submitted' }, userRole: 'analyst', isCurrentApprover: false };
  },
}));
vi.mock('@/hooks/useDealMemoComments', () => ({
  useDealMemoComments: () => ({ getCommentsForSection: () => [], getCommentCountForSection: () => 0 }),
}));
vi.mock('@/hooks/useFinancialComments', () => ({ useFinancialComments: () => ({ comments: [] }) }));
vi.mock('@/components/deal/MemoSectionContextMenu', () => ({
  MemoSectionContextMenu: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/deal/MemoCommentThread', () => ({ MemoCommentThread: () => null }));
vi.mock('@/components/deal/MemoAuditLogPopover', () => ({
  MemoAuditLogPopover: ({ onRevert }: { onRevert?: (entry: unknown) => void }) => (
    <button onClick={() => onRevert?.({ field_changed: 'other_notes', old_value: 'Older other' })}>Revert other</button>
  ),
}));

const memo = () => h.db.tables.deal_memos[0];
const memoWrites = () => h.db.writes.filter((w: any) => w.table === 'deal_memos');
const box = (label: RegExp) => screen.getByPlaceholderText(label) as HTMLTextAreaElement;
const narrative = () => box(/Describe the company/);
const lenderNotes = () => box(/specific lenders/);
const otherNotes = () => box(/Recommendations, observations/);
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const button = (name: string | RegExp) => screen.getByRole('button', { name });

async function open() {
  fireEvent.click(button('Deal Memo'));
  await screen.findByPlaceholderText(/Describe the company/);
}
const close = () => fireEvent.click(button('Close'));

beforeEach(() => {
  h.db.reset();
  h.toast.mockClear();
  h.logChanges.mockClear();
  h.db.tables.deal_memos = [{
    id: 'memo-1', deal_id: 'deal-1', narrative: 'Story', highlights: 'Fast growth', hurdles: '',
    lender_notes: 'Lender text', analyst_notes: null, other_notes: 'Other text', updated_at: h.db.stamp(),
  }];
  render(<DealMemoDialog dealId="deal-1" companyName="Acme" />);
});
afterEach(cleanup);

describe('Deal Memo saving', () => {
  it('shows the new text after save, close and reopen', async () => {
    await open();
    type(narrative(), 'New story');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(memo().narrative).toBe('New story'));
    close();
    await open();
    expect(narrative().value).toBe('New story');
    expect(memoWrites()).toHaveLength(1);
  });

  it('saves on close, and reopening does not bring back the old text', async () => {
    await open();
    type(narrative(), 'Closed with this');
    close();
    await open();
    expect(narrative().value).toBe('Closed with this');
    expect(memo().narrative).toBe('Closed with this');
    expect(memoWrites()).toHaveLength(1);
  });

  it("sends only the changed field, so a teammate's edit to another field survives", async () => {
    await open();
    memo().lender_notes = 'Teammate wrote this';
    type(narrative(), 'Mine');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(memoWrites()).toHaveLength(1));
    expect(memoWrites()[0].values).toEqual({ narrative: 'Mine', updated_by: 'user-1' });
    expect(memo().lender_notes).toBe('Teammate wrote this');
    await waitFor(() => expect(lenderNotes().value).toBe('Teammate wrote this'));

    // The next save still leaves the teammate's field alone.
    type(otherNotes(), 'Also mine');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(memoWrites()).toHaveLength(2));
    expect(memoWrites()[1].values).toEqual({ other_notes: 'Also mine', updated_by: 'user-1' });
  });

  it('keeps text typed while a save is running, and saves it next', async () => {
    await open();
    const release = h.db.holdNext('deal_memos', 'update');
    type(narrative(), 'First');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(memoWrites()).toHaveLength(1));
    type(narrative(), 'First and second');
    type(otherNotes(), 'Typed during the save');
    await act(async () => release());
    expect(narrative().value).toBe('First and second');
    expect(otherNotes().value).toBe('Typed during the save');
    expect(screen.getByText('Unsaved changes...')).toBeInTheDocument();
    await waitFor(() => expect(memo().narrative).toBe('First and second'), { timeout: 3000 });
    expect(memo().other_notes).toBe('Typed during the save');
  });

  it('keeps a failed save on screen and marked unsaved, even after closing', async () => {
    await open();
    h.db.failNext('deal_memos', 'update');
    type(narrative(), 'Not yet');
    fireEvent.click(button('Save'));
    await screen.findByText(/Save failed/);
    expect(narrative().value).toBe('Not yet');
    h.db.failNext('deal_memos', 'update');
    close();
    await open();
    expect(narrative().value).toBe('Not yet');
    expect(memo().narrative).toBe('Story');
    fireEvent.click(button('Save'));
    await waitFor(() => expect(memo().narrative).toBe('Not yet'));
  });

  it('shows Retry when loading fails, with no empty boxes and no save', async () => {
    h.db.failNext('deal_memos', 'select');
    fireEvent.click(button('Deal Memo'));
    await screen.findByText("Couldn't load the deal memo.");
    expect(screen.queryByPlaceholderText(/Describe the company/)).not.toBeInTheDocument();
    expect(button('Save')).toBeDisabled();
    await act(async () => { await h.approvalSave!(); });
    expect(memoWrites()).toHaveLength(0);
    fireEvent.click(button('Retry'));
    expect(await screen.findByDisplayValue('Story')).toBeInTheDocument();
    expect(memoWrites()).toHaveLength(0);
  });

  it('writes only the reverted field on Revert', async () => {
    await open();
    memo().lender_notes = 'Teammate wrote this';
    fireEvent.click(button('Revert other'));
    await waitFor(() => expect(memoWrites()).toHaveLength(1), { timeout: 3000 });
    expect(memoWrites()[0].values).toEqual({ other_notes: 'Older other', updated_by: 'user-1' });
    expect(memo().lender_notes).toBe('Teammate wrote this');
  });

  it('writes only the changed field on the approval save, and nothing when unchanged', async () => {
    await open();
    await act(async () => { await h.approvalSave!(); });
    expect(memoWrites()).toHaveLength(0);
    type(otherNotes(), 'For approval');
    await act(async () => { await h.approvalSave!(); });
    expect(memoWrites()[0].values).toEqual({ other_notes: 'For approval', updated_by: 'user-1' });
  });
});
