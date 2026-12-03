import { describe, it, expect } from 'vitest';
import {
  STANDARD_PASS_REASONS,
  NEW_PASS_REASONS,
  mergeStandardPassReasons,
  splitPassReasons,
  passReasonCategories,
  legacyOtherPassText,
  buildPassReasonValue,
  composePassNote,
  extractOtherPassNote,
  countPassReasonCategories,
} from './passReasons';

const METRIC = 'Metric Issues (Inefficient Customer Acquisition, poor LTV/CAC ratio, high S&M spend)';

describe('pass reason pick list', () => {
  it('has the six new labels spelled exactly, after the existing ones and before Other / No Reason Given', () => {
    const labels = STANDARD_PASS_REASONS.map((r) => r.label);
    expect(labels.slice(13)).toEqual([
      'Deal Size',
      'Structure / Product Fit',
      'Timing',
      'Geography',
      'Sponsorship / Equity Backing',
      'Legal / Reputational',
      'Other',
      'No Reason Given',
    ]);
    expect(labels[0]).toBe('Flat or Declining Revenue Growth');
    expect(labels[12]).toBe("Pipeline Challenges (too busy, deal size, won't make it through committee)");
  });

  it('adds the new labels to a saved list without changing existing options', () => {
    const saved = [
      { id: 'a', label: 'Low Gross Margins' },
      { id: 'custom', label: 'My Custom Reason' },
      { id: 'no-reason', label: 'No Reason Given' },
      { id: 'other', label: 'Other' },
    ];
    const merged = mergeStandardPassReasons(saved);
    expect(merged.map((r) => r.label)).toEqual([
      'Low Gross Margins',
      'My Custom Reason',
      ...NEW_PASS_REASONS.map((r) => r.label),
      'Other',
      'No Reason Given',
    ]);
    expect(merged[0]).toEqual(saved[0]);
  });

  it('does not duplicate a new label that is already saved', () => {
    const merged = mergeStandardPassReasons([{ id: 'x', label: 'deal size' }, { id: 'other', label: 'Other' }]);
    expect(merged.filter((r) => r.label.toLowerCase() === 'deal size')).toHaveLength(1);
    expect(mergeStandardPassReasons(merged)).toEqual(merged);
  });
});

describe('reading stored pass reasons', () => {
  it('keeps a label with commas inside parentheses as one value', () => {
    expect(splitPassReasons(`${METRIC}, Deal Size`)).toEqual([METRIC, 'Deal Size']);
    expect(splitPassReasons(`Timing, ${METRIC}`)).toEqual(['Timing', METRIC]);
  });

  it('recognises each new label as its own category', () => {
    expect(passReasonCategories('Deal Size')).toEqual(['Deal Size']);
    expect(passReasonCategories('Structure / Product Fit, Sponsorship / Equity Backing, Legal / Reputational')).toEqual([
      'Structure / Product Fit',
      'Sponsorship / Equity Backing',
      'Legal / Reputational',
    ]);
  });

  it('reads legacy "Other: text" as Other and keeps its text together', () => {
    const raw = 'Other: too early, wants two more quarters, Geography';
    expect(passReasonCategories(raw)).toEqual(['Other', 'Geography']);
    expect(legacyOtherPassText(raw)).toBe('too early, wants two more quarters');
  });

  it('returns nothing for empty values', () => {
    expect(splitPassReasons(null)).toEqual([]);
    expect(splitPassReasons('')).toEqual([]);
  });
});

describe('saving a pass', () => {
  it('never stores free text in pass_reason', () => {
    expect(buildPassReasonValue(['Deal Size', 'Other: something custom'])).toBe('Deal Size, Other');
    expect(buildPassReasonValue(['Other', 'Other: again'])).toBe('Other');
  });

  it('writes the Other note to the notes with the "Pass reason: " prefix', () => {
    const note = composePassNote({ labels: ['Deal Size', 'Other'], otherNote: ' only lends to hospitals ', extraNote: 'Revisit in Q1' });
    expect(note).toBe('Lender passed due to Deal Size, Other — Pass reason: only lends to hospitals — Revisit in Q1');
    expect(extractOtherPassNote(note)).toBe('only lends to hospitals');
  });

  it('adds no Pass reason note when there is no Other note', () => {
    expect(composePassNote({ labels: ['Timing'] })).toBe('Lender passed due to Timing');
    expect(extractOtherPassNote('Lender passed due to Timing')).toBe('');
  });
});

import { checkPassReasonLabels, resolvePassReasonOptions } from './passReasons';

describe('shared pass reason pick list', () => {
  const METRIC = 'Metric Issues (Inefficient Customer Acquisition, poor LTV/CAC ratio, high S&M spend)';
  it('uses the defaults when a workspace has saved nothing', () => {
    expect(resolvePassReasonOptions(null).map((r) => r.label)).toEqual(STANDARD_PASS_REASONS.map((r) => r.label));
  });
  it('adds the six new categories to a saved list before Other', () => {
    const labels = resolvePassReasonOptions([{ id: 'a', label: 'Custom' }, { id: 'other', label: 'Other' }]).map((r) => r.label);
    expect(labels).toEqual(['Custom', 'Deal Size', 'Structure / Product Fit', 'Timing', 'Geography', 'Sponsorship / Equity Backing', 'Legal / Reputational', 'Other']);
  });
  it('treats the Metric Issues label as one value', () => {
    const r = checkPassReasonLabels(`${METRIC}, Deal Size`, STANDARD_PASS_REASONS);
    expect(r.labels).toEqual([METRIC, 'Deal Size']);
    expect(r.unknown).toEqual([]);
  });
  it('fixes spelling case and reports labels that are not in the list', () => {
    const r = checkPassReasonLabels('deal size, Too small', STANDARD_PASS_REASONS);
    expect(r.value).toBe('Deal Size, Too small');
    expect(r.unknown).toEqual(['Too small']);
  });
});

describe('pass reason chart counts', () => {
  const count = (raws: Array<string | null>) =>
    Object.fromEntries(countPassReasonCategories(raws).map((c) => [c.category, c.count]));

  it('counts each category of a multi-reason pass, including the six new reasons', () => {
    const counts = count(['Deal Size, Timing', 'Deal Size', 'Geography', `${METRIC}, Legal / Reputational`, null, '']);
    expect(counts['Deal Size']).toBe(2);
    expect(counts['Timing']).toBe(1);
    expect(counts['Geography']).toBe(1);
    expect(counts['Legal / Reputational']).toBe(1);
    expect(counts[METRIC]).toBe(1);
  });

  it('lists the six new reasons at 0 when no pass uses them and leaves unused older reasons out', () => {
    const list = countPassReasonCategories(['Industry or Sector']);
    expect(list[0]).toEqual({ category: 'Industry or Sector', count: 1 });
    expect(list.slice(1)).toEqual(NEW_PASS_REASONS.map((r) => ({ category: r.label, count: 0 })));
  });

  it('merges case differences and legacy "Other: text" into the pick-list category', () => {
    const counts = count(['Refinancing too much', 'Refinancing Too Much', 'Other: too small, not enough AR', 'Other']);
    expect(counts['Refinancing Too Much']).toBe(2);
    expect(counts['Other']).toBe(2);
    expect(Object.keys(counts).some((k) => k.startsWith('Other:'))).toBe(false);
  });

  it('keeps a reason that is not in the pick list as its own category, sorted by count', () => {
    const list = countPassReasonCategories(['Wrong geo', 'Wrong geo', 'Timing']);
    expect(list[0]).toEqual({ category: 'Wrong geo', count: 2 });
    expect(list[1]).toEqual({ category: 'Timing', count: 1 });
  });
});
