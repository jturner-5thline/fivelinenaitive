import { describe, expect, it } from 'vitest';
import { describeMoves, displayValue, fieldLabel, mergeableIds } from '../companyMerge';

describe('company merge preview helpers', () => {
  it('lists what moves with singular and plural labels and skips empty counts', () => {
    expect(describeMoves({ deals_referred_by: 5, contacts: 1, tasks: 0 })).toEqual(['1 contact', '5 referred deals']);
  });
  it('still shows a count the app has no label for', () => {
    expect(describeMoves({ some_new_thing: 2 })).toEqual(['2 some new thing']);
  });
  it('returns nothing when nothing moves', () => {
    expect(describeMoves({})).toEqual([]);
    expect(describeMoves(null)).toEqual([]);
  });
  it('never offers the kept company as a duplicate and drops repeats', () => {
    expect(mergeableIds('keep', ['a', 'keep', 'a', 'b', ''])).toEqual(['a', 'b']);
  });
  it('formats field names and values for display', () => {
    expect(fieldLabel('hq_city')).toBe('HQ city');
    expect(displayValue(['a', 'b'])).toBe('a, b');
    expect(displayValue(null)).toBe('—');
  });
});
