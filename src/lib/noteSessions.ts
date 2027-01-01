/**
 * What this browser knows about each note it has open, or has closed with
 * typing that isn't saved yet. It lives outside the editor so switching notes
 * or tabs can't lose that typing.
 */
export interface NoteVersionRef {
  content: string;
  updatedAt: string;
}

export type SaveContentResult =
  | { status: 'saved'; base: NoteVersionRef }
  | { status: 'conflict'; theirs: NoteVersionRef }
  | { status: 'failed' };

export interface NoteSession {
  /** The saved version last loaded or saved here. */
  base: NoteVersionRef;
  /** The editor's rendering of `base`; text that differs from it is unsaved. */
  savedHtml: string | null;
  /** Content saves for this note run one at a time. */
  chain: Promise<void>;
  saving: number;
  problem: 'failed' | 'conflict' | null;
  /** The newer saved version, while there is a conflict. */
  theirs: NoteVersionRef | null;
  /** Unsaved typing from an editor that has closed. */
  leftHtml: string | null;
  leftTitle: string | null;
  discarded: boolean;
  /** Open editors, told when a save finishes. */
  listeners: Set<() => void>;
}

const sessions = new Map<string, NoteSession>();
const keyFor = (userId: string | undefined, noteId: string) => `${userId ?? ''}:${noteId}`;
const hasLeftovers = (s: NoteSession) => !s.discarded && (s.leftHtml !== null || s.leftTitle !== null);

export function openNoteSession(
  userId: string | undefined,
  note: { id: string; content: string | null; updated_at: string },
): NoteSession {
  const key = keyFor(userId, note.id);
  let session = sessions.get(key);
  if (!session) {
    session = {
      base: { content: note.content ?? '', updatedAt: note.updated_at },
      savedHtml: null,
      chain: Promise.resolve(),
      saving: 0,
      problem: null,
      theirs: null,
      leftHtml: null,
      leftTitle: null,
      discarded: false,
      listeners: new Set(),
    };
    sessions.set(key, session);
  }
  return session;
}

/** Forget a closed note once nothing about it is waiting. */
export function releaseNoteSession(userId: string | undefined, noteId: string) {
  const key = keyFor(userId, noteId);
  const session = sessions.get(key);
  if (session && !session.listeners.size && !session.saving && !hasLeftovers(session)) sessions.delete(key);
}

/** The person is deleting the note, so its waiting typing goes with it. */
export function setNoteDiscarded(userId: string | undefined, noteId: string, discarded: boolean) {
  const session = sessions.get(keyFor(userId, noteId));
  if (session) session.discarded = discarded;
}

export function resetNoteSessions() {
  sessions.clear();
}

// Closing the browser tab would lose typing left behind in a closed note, so ask first.
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    if (![...sessions.values()].some(hasLeftovers)) return;
    event.preventDefault();
    event.returnValue = '';
  });
}
