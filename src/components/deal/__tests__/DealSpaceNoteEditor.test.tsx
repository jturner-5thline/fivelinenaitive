import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useDealSpaceNotes, type NoteVersion } from '@/hooks/useDealSpaceNotes';
import { resetNoteSessions } from '@/lib/noteSessions';
import { DealSpaceNoteEditor } from '../DealSpaceNoteEditor';

const h = vi.hoisted(() => ({ db: null as any, user: { id: 'me', email: 'a@b.co' }, toast: vi.fn() }));

vi.mock('@/integrations/supabase/client', async () => {
  const { createFakeDb } = await import('@/test/fakeDb');
  h.db = createFakeDb();
  return { supabase: h.db.client };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }));
vi.mock('@/hooks/use-toast', () => ({ toast: h.toast }));
// Lets the test restore a version the way the Version history dialog does.
vi.mock('../notes/NoteVersionHistory', () => ({
  NoteVersionHistory: ({ noteId, onRestore }: { noteId: string; onRestore: (id: string, v: NoteVersion) => void }) => (
    <button onClick={() => onRestore(noteId, { title: 'Note A', content: '<p>Restored text</p>' } as NoteVersion)}>
      Restore test version
    </button>
  ),
}));

function Harness({ noteId }: { noteId: string | null }) {
  const { notes, updateNote, saveNoteContent, fetchVersions, restoreVersion } = useDealSpaceNotes('deal-1');
  const note = notes.find((n) => n.id === noteId);
  return (
    <TooltipProvider>
      {note && (
        <DealSpaceNoteEditor
          note={note}
          onUpdate={updateNote}
          onSaveContent={saveNoteContent}
          onDownload={() => {}}
          dealId="deal-1"
          isFullscreen={false}
          onToggleFullscreen={() => {}}
          showComments={false}
          onToggleComments={() => {}}
          fetchVersions={fetchVersions}
          restoreVersion={restoreVersion}
        />
      )}
    </TooltipProvider>
  );
}

const row = (id: string) => h.db.tables.deal_space_notes.find((n: any) => n.id === id);
const saved = (id: string) => row(id).content;
const writes = () => h.db.writes.filter((w: any) => w.table === 'deal_space_notes' && w.matched > 0);
const editor = () => (document.querySelector('.ProseMirror') as any).editor;
const text = () => editor().getText();
const status = () => screen.getByRole('status').textContent;
const typeAtEnd = (value: string) =>
  act(() => { editor().commands.insertContentAt(editor().state.doc.content.size - 1, value); });
/** Someone else saves the note; `live` also delivers the live update. */
async function teammate(changes: Record<string, unknown>, live = false) {
  Object.assign(row('a'), changes, { updated_at: h.db.stamp() });
  if (live) await act(async () => h.db.emitChange());
}
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const warning = /Someone else changed this note\. Your text isn't saved yet\./;

let view: ReturnType<typeof render>;
const showNote = (id: string | null) => view.rerender(<Harness noteId={id} />);
async function openNote(id = 'a') {
  view = render(<Harness noteId={id} />);
  await screen.findByRole('status');
}

beforeEach(() => {
  resetNoteSessions();
  h.db.reset();
  h.toast.mockClear();
  h.db.tables.deals = [{ id: 'deal-1', company_id: 'company-1', company: 'Acme' }];
  const note = (id: string, title: string, content: string) => ({
    id, title, content, deal_id: 'deal-1', user_id: 'me', template_name: null, tags: [], updated_at: h.db.stamp(),
  });
  h.db.tables.deal_space_notes = [note('a', 'Note A', '<p>Alpha</p>'), note('b', 'Note B', '<p>Beta</p>')];
});
afterEach(cleanup);

describe('Deal notes', () => {
  it("shows a teammate's edit when nothing is unsaved, without saving and keeping the cursor", async () => {
    await openNote();
    act(() => { editor().commands.setTextSelection(3); });
    await teammate({ content: '<p>Alpha</p><p>From a teammate</p>' }, true);
    await waitFor(() => expect(text()).toContain('From a teammate'));
    expect(editor().state.selection.from).toBe(3);
    await wait(1200);
    expect(writes()).toHaveLength(0);
    expect(status()).toBe('All changes saved');
  });

  it('warns and writes nothing when the saved note changed under unsaved typing', async () => {
    await openNote();
    typeAtEnd(' mine');
    expect(status()).toBe('Unsaved changes');
    await teammate({ content: '<p>Theirs</p>' }); // no live update: the save itself must catch it
    await screen.findByText(warning, undefined, { timeout: 3000 });
    typeAtEnd(' more');
    await wait(1200);
    expect(saved('a')).toBe('<p>Theirs</p>');
    expect(writes()).toHaveLength(0);
    expect(text()).toBe('Alpha mine more');
    expect(status()).toBe('Not saved');
  });

  it('Keep mine saves over their version', async () => {
    await openNote();
    typeAtEnd(' mine');
    await teammate({ content: '<p>Theirs</p>' }, true);
    fireEvent.click(await screen.findByRole('button', { name: 'Keep mine' }, { timeout: 3000 }));
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha mine</p>'));
    await waitFor(() => expect(status()).toBe('All changes saved'));
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('Load their version shows theirs and writes nothing', async () => {
    await openNote();
    typeAtEnd(' mine');
    await teammate({ content: '<p>Theirs</p>' });
    fireEvent.click(await screen.findByRole('button', { name: 'Load their version' }, { timeout: 3000 }));
    expect(text()).toBe('Theirs');
    await wait(1200);
    expect(writes()).toHaveLength(0);
    expect(status()).toBe('All changes saved');
  });

  it('does not warn about its own save coming back, even if the person kept typing', async () => {
    await openNote();
    const release = h.db.holdNext('deal_space_notes', 'update');
    typeAtEnd(' one');
    await waitFor(() => expect(writes()).toHaveLength(1), { timeout: 3000 });
    typeAtEnd(' two');
    await act(async () => h.db.emitChange()); // arrives before the save answers
    await act(async () => release());
    await act(async () => h.db.emitChange());
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha one two</p>'), { timeout: 3000 });
    await waitFor(() => expect(status()).toBe('All changes saved'));
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    expect(text()).toBe('Alpha one two');
  });

  it('does not warn when only the title, pin or folder changed', async () => {
    await openNote();
    typeAtEnd(' mine');
    await teammate({ is_pinned: true, folder: 'Q&A' }); // moves the timestamp, not the text
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha mine</p>'), { timeout: 3000 });
    fireEvent.change(screen.getByPlaceholderText('Untitled document'), { target: { value: 'Renamed' } });
    fireEvent.blur(screen.getByPlaceholderText('Untitled document'));
    await waitFor(() => expect(row('a').title).toBe('Renamed'));
    typeAtEnd(' again');
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha mine again</p>'), { timeout: 3000 });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it('keeps a failed save on screen as Not saved until it goes through', async () => {
    await openNote();
    h.db.failNext('deal_space_notes', 'update');
    typeAtEnd(' mine');
    await waitFor(() => expect(status()).toBe('Not saved'), { timeout: 3000 });
    expect(text()).toBe('Alpha mine');
    expect(saved('a')).toBe('<p>Alpha</p>');
    fireEvent.click(screen.getByRole('button', { name: 'Not saved' }));
    await waitFor(() => expect(status()).toBe('All changes saved'));
    expect(saved('a')).toBe('<p>Alpha mine</p>');
  });

  it('shows a failed title save as Not saved', async () => {
    await openNote();
    h.db.failNext('deal_space_notes', 'update');
    fireEvent.change(screen.getByPlaceholderText('Untitled document'), { target: { value: 'Renamed' } });
    fireEvent.blur(screen.getByPlaceholderText('Untitled document'));
    await waitFor(() => expect(status()).toBe('Not saved'));
    expect(screen.getByPlaceholderText('Untitled document')).toHaveValue('Renamed');
  });

  it('saves waiting typing to the note it was typed in when switching notes', async () => {
    await openNote('a');
    typeAtEnd(' typed in A');
    showNote('b');
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha typed in A</p>'));
    expect(saved('b')).toBe('<p>Beta</p>');
    expect(text()).toBe('Beta');
    await wait(1200);
    expect(writes()).toHaveLength(1);
  });

  it('saves waiting typing when the notes tab is closed', async () => {
    await openNote();
    typeAtEnd(' last words');
    view.unmount();
    await waitFor(() => expect(saved('a')).toBe('<p>Alpha last words</p>'));
  });

  it("keeps typing that couldn't save after leaving the note, and shows it again", async () => {
    await openNote('a');
    typeAtEnd(' mine');
    await teammate({ content: '<p>Theirs</p>' });
    showNote('b');
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Your text in "Note A" isn\'t saved' }),
    ));
    expect(saved('a')).toBe('<p>Theirs</p>');
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
    showNote('a');
    await screen.findByText(warning);
    expect(text()).toBe('Alpha mine');
    expect(saved('a')).toBe('<p>Theirs</p>');
  });

  it('says Not saved when the database refuses the change without an error', async () => {
    // What happens when someone types in a note another person created.
    const original = h.db.client.from;
    h.db.client.from = (table: string) => {
      const query = original(table);
      const update = query.update;
      query.update = (values: unknown) => { update(values); query.eq('user_id', 'nobody'); return query; };
      return query;
    };
    try {
      await openNote();
      typeAtEnd(' mine');
      await waitFor(() => expect(status()).toBe('Not saved'), { timeout: 3000 });
      expect(text()).toBe('Alpha mine');
    } finally {
      h.db.client.from = original;
    }
  });

  it('shows a restored version, saving waiting typing first', async () => {
    await openNote();
    typeAtEnd(' mine');
    fireEvent.click(screen.getByRole('button', { name: 'Restore test version' }));
    await waitFor(() => expect(text()).toBe('Restored text'));
    expect(writes().map((w: any) => w.values.content)).toEqual(['<p>Alpha mine</p>', '<p>Restored text</p>']);
    await wait(1200);
    expect(writes()).toHaveLength(2);
    expect(status()).toBe('All changes saved');
  });

  it('does not mark a note changed when loading it or re-signing its image links', async () => {
    row('a').content = '<p>Alpha<img src="https://old.test/x" data-storage-path="deal-1/notes/x.png"></p>';
    await openNote();
    await waitFor(() => expect(editor().getHTML()).toContain('token=fresh'));
    await teammate({ content: '<p>New<img src="https://old.test/y" data-storage-path="deal-1/notes/y.png"></p>' }, true);
    await waitFor(() => expect(editor().getHTML()).toContain('y.png?token=fresh'));
    await wait(1200);
    expect(writes()).toHaveLength(0);
    expect(status()).toBe('All changes saved');
  });
});
