/**
 * What is typed in the Deal Memo boxes, kept apart from what is saved, so a
 * save writes only the fields this person changed.
 */
export const MEMO_FIELDS = [
  'narrative', 'highlights', 'hurdles', 'lender_notes', 'analyst_notes', 'other_notes',
] as const;

export type MemoField = (typeof MEMO_FIELDS)[number];
export type MemoText = Record<MemoField, string>;
type MemoRow = Partial<Record<MemoField, string | null>> | null;

export interface MemoDraft {
  /** Text in the boxes. */
  values: MemoText;
  /** Box text as last loaded or saved; a box that differs is unsaved. */
  saved: MemoText;
  /** Database text last seen, to tell when someone else changed a field. */
  row: MemoText;
}

const blank = (): MemoText => ({
  narrative: '', highlights: '', hurdles: '', lender_notes: '', analyst_notes: '', other_notes: '',
});

export const emptyMemoDraft = (): MemoDraft => ({ values: blank(), saved: blank(), row: blank() });

export const changedMemoFields = (draft: MemoDraft): MemoField[] =>
  MEMO_FIELDS.filter((field) => draft.values[field] !== draft.saved[field]);

/** The narrative box shows the deal's narrative until the memo has its own. */
const boxText = (field: MemoField, raw: string, dealNarrative: string) =>
  field === 'narrative' ? raw || dealNarrative : raw;

/** A freshly loaded memo fills every box that has nothing unsaved in it. */
export function loadMemoDraft(draft: MemoDraft, memo: MemoRow, dealNarrative = ''): MemoDraft {
  const next: MemoDraft = { values: { ...draft.values }, saved: { ...draft.saved }, row: { ...draft.row } };
  for (const field of MEMO_FIELDS) {
    const raw = memo?.[field] ?? '';
    const text = boxText(field, raw, dealNarrative);
    if (draft.values[field] === draft.saved[field]) next.values[field] = text;
    next.saved[field] = text;
    next.row[field] = raw;
  }
  return next;
}

/**
 * Take in the row returned by a save. `sent` is what was written; anything
 * typed since stays in the box and stays unsaved.
 */
export function applySavedMemo(
  draft: MemoDraft,
  sent: Partial<MemoText>,
  memo: MemoRow,
  dealNarrative = '',
): MemoDraft {
  const next: MemoDraft = { values: { ...draft.values }, saved: { ...draft.saved }, row: { ...draft.row } };
  for (const field of MEMO_FIELDS) {
    const raw = memo?.[field] ?? '';
    const written = sent[field];
    if (written !== undefined) {
      next.saved[field] = written;
    } else if (raw !== draft.row[field]) {
      const text = boxText(field, raw, dealNarrative);
      if (draft.values[field] === draft.saved[field]) next.values[field] = text;
      next.saved[field] = text;
    }
    next.row[field] = raw;
  }
  return next;
}
