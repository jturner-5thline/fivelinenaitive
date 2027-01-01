import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createDocument, type Editor } from '@tiptap/core';
import { toast } from '@/hooks/use-toast';
import {
  releaseNoteSession,
  type NoteSession,
  type NoteVersionRef,
  type SaveContentResult,
} from '@/lib/noteSessions';

export type NoteContentStatus = 'saved' | 'dirty' | 'saving' | 'failed' | 'conflict';

const SAVE_DELAY_MS = 1000;

const isOlder = (a: string, b: string) => Date.parse(a) < Date.parse(b);

/**
 * Put saved text into an open editor without counting it as typing: no save,
 * no undo step, and only the part that differs is replaced so the cursor stays.
 */
function showDocument(editor: Editor, html: string) {
  const next = createDocument(html || '', editor.schema, editor.options.parseOptions);
  const current = editor.state.doc;
  const start = current.content.findDiffStart(next.content);
  if (start === null) return;
  let { a: endCurrent, b: endNext } = current.content.findDiffEnd(next.content)!;
  const overlap = start - Math.min(endCurrent, endNext);
  if (overlap > 0) {
    endCurrent += overlap;
    endNext += overlap;
  }
  let tr = editor.state.tr.replace(start, endCurrent, next.slice(start, endNext));
  if (!tr.doc.content.eq(next.content)) {
    tr = editor.state.tr.replaceWith(0, current.content.size, next.content);
  }
  editor.view.dispatch(tr.setMeta('preventUpdate', true).setMeta('addToHistory', false));
}

interface Options {
  editor: Editor | null;
  note: { id: string; title: string; content: string | null; updated_at: string };
  userId: string | undefined;
  session: NoteSession;
  onSaveContent: (noteId: string, content: string, base: NoteVersionRef | null) => Promise<SaveContentResult>;
  /** Called after saved text has been put into the editor. */
  onDocumentShown: () => void;
}

export function useNoteContentSync({ editor, note, userId, session, onSaveContent, onDocumentShown }: Options) {
  const [status, setStatus] = useState<NoteContentStatus>(
    () => session.problem ?? (session.leftHtml !== null ? 'dirty' : 'saved'),
  );
  const [revision, setRevision] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();
  const saveRef = useRef(onSaveContent);
  saveRef.current = onSaveContent;
  const shownRef = useRef(onDocumentShown);
  shownRef.current = onDocumentShown;
  const noteId = note.id;

  const refresh = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    setStatus(
      session.saving ? 'saving'
        : session.problem ?? (editor.getHTML() === session.savedHtml ? 'saved' : 'dirty'),
    );
    setRevision((r) => r + 1);
  }, [editor, session]);

  const notify = useCallback(() => session.listeners.forEach((listener) => listener()), [session]);

  /** Queue a save of exactly this text. `keepMine` writes over a newer version on purpose. */
  const queueSave = useCallback((html: string, keepMine = false) => {
    session.chain = session.chain.then(async () => {
      if (session.discarded) return;
      if (!keepMine) {
        if (session.problem === 'conflict') return; // waits for the person's choice
        if (html === session.savedHtml) {
          session.problem = null;
          if (session.leftHtml === html) session.leftHtml = null;
          notify();
          return;
        }
      }
      session.saving += 1;
      notify();
      let result: SaveContentResult;
      try {
        result = await saveRef.current(noteId, html, keepMine ? null : session.base);
      } catch {
        result = { status: 'failed' };
      }
      session.saving -= 1;
      if (result.status === 'saved') {
        session.base = result.base;
        session.savedHtml = html;
        session.problem = null;
        session.theirs = null;
        if (session.leftHtml === html) session.leftHtml = null;
      } else if (result.status === 'conflict') {
        session.problem = 'conflict';
        session.theirs = result.theirs;
      } else {
        session.problem = 'failed';
      }
      notify();
    });
    return session.chain;
  }, [session, noteId, notify]);

  const saveNow = useCallback(() => {
    clearTimeout(timerRef.current);
    if (!editor || editor.isDestroyed) return session.chain;
    return queueSave(editor.getHTML());
  }, [editor, queueSave, session]);

  const scheduleSave = useCallback(() => {
    clearTimeout(timerRef.current);
    // Serialize the document only once the person pauses, not on every change.
    timerRef.current = setTimeout(() => { void saveNow(); }, SAVE_DELAY_MS);
  }, [saveNow]);

  /** Show a saved version and treat it as what this person has loaded. */
  const show = useCallback((version: NoteVersionRef) => {
    if (!editor) return;
    showDocument(editor, version.content);
    session.base = version;
    session.savedHtml = editor.getHTML();
    session.problem = null;
    session.theirs = null;
    session.leftHtml = null;
    setStatus('saved');
    shownRef.current();
  }, [editor, session]);

  useEffect(() => {
    if (!editor) return;
    session.listeners.add(refresh);
    if (session.savedHtml === null) session.savedHtml = editor.getHTML();
    // Typing left behind when this note was closed comes back, still unsaved.
    if (session.leftHtml !== null) {
      showDocument(editor, session.leftHtml);
      shownRef.current();
      if (session.problem !== 'conflict') scheduleSave();
    }
    refresh();
    return () => { session.listeners.delete(refresh); };
  }, [editor, session, refresh, scheduleSave]);

  // The person's own changes. Text loaded by showDocument never gets here.
  useEffect(() => {
    if (!editor) return;
    const onUpdate = () => {
      setStatus(session.saving ? 'saving' : session.problem === 'conflict' ? 'conflict' : 'dirty');
      scheduleSave();
    };
    editor.on('update', onUpdate);
    return () => { editor.off('update', onUpdate); };
  }, [editor, session, scheduleSave]);

  // A newer saved version arrived (teammate, restore, or our own save coming back).
  useEffect(() => {
    if (!editor) return;
    const incoming = { content: note.content ?? '', updatedAt: note.updated_at };
    if (isOlder(incoming.updatedAt, session.base.updatedAt)) return;
    if (incoming.content === session.base.content) {
      session.base = incoming; // only the title, pin or folder changed
      return;
    }
    if (session.problem === 'conflict') {
      session.theirs = incoming;
      return;
    }
    // With a save running or typing unsaved, the save itself checks the database.
    if (session.saving || editor.getHTML() !== session.savedHtml) return;
    show(incoming);
  }, [editor, session, show, note.content, note.updated_at, revision]);

  useEffect(() => {
    if (!editor) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (editor.isDestroyed || (editor.getHTML() === session.savedHtml && !session.problem)) return;
      void saveNow();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [editor, session, saveNow]);

  // Closing the editor (another note or tab) saves waiting typing to this note.
  const titleRef = useRef(note.title);
  titleRef.current = note.title;
  useLayoutEffect(() => () => {
    clearTimeout(timerRef.current);
    if (!editor || editor.isDestroyed || session.savedHtml === null) return;
    const html = editor.getHTML();
    if (html === session.savedHtml && !session.saving) {
      session.leftHtml = null;
      session.problem = null;
      // Listeners are removed just after this, so release on the next tick.
      queueMicrotask(() => releaseNoteSession(userId, noteId));
      return;
    }
    session.leftHtml = html;
    void queueSave(html).then(() => {
      if (session.problem && session.leftHtml !== null && !session.listeners.size && !session.discarded) {
        toast({
          title: `Your text in "${titleRef.current}" isn't saved`,
          description: 'Open the note again to save it.',
          variant: 'destructive',
        });
      }
      releaseNoteSession(userId, noteId);
    });
  }, [editor, session, queueSave, userId, noteId]);

  const loadTheirs = useCallback(() => {
    clearTimeout(timerRef.current);
    const theirs = session.theirs;
    if (!theirs) return;
    const current = { content: note.content ?? '', updatedAt: note.updated_at };
    show(isOlder(theirs.updatedAt, current.updatedAt) ? current : theirs);
  }, [session, show, note.content, note.updated_at]);

  const keepMine = useCallback(() => {
    clearTimeout(timerRef.current);
    if (editor) void queueSave(editor.getHTML(), true);
  }, [editor, queueSave]);

  /** Save waiting typing now; true when nothing is left unsaved. */
  const flush = useCallback(async () => {
    await saveNow();
    return !session.problem && !!editor && editor.getHTML() === session.savedHtml;
  }, [editor, session, saveNow]);

  return { status, saveNow, loadTheirs, keepMine, flush };
}
