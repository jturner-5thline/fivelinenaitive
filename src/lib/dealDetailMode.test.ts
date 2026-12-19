import { describe, it, expect } from 'vitest';
import { resolveDealDetailMode, DEALS_LG_QUERY } from './dealDetailMode';

const base = {
  hasSelectedDeal: true,
  viewMode: 'list' as const,
  showMilestones: false,
  showDuplicates: false,
  forcedOverlay: false,
  isBelowLg: false,
};

describe('resolveDealDetailMode', () => {
  it('uses the lg breakpoint', () => {
    expect(DEALS_LG_QUERY).toBe('(min-width: 1024px)');
  });

  it('list view on a wide screen shows the inline pane, not the pop-up', () => {
    expect(resolveDealDetailMode(base)).toEqual({ showInlineDetail: true, showOverlayDetail: false });
  });

  it('list view below lg opens the pop-up because the inline pane is hidden there', () => {
    expect(resolveDealDetailMode({ ...base, isBelowLg: true })).toEqual({
      showInlineDetail: false,
      showOverlayDetail: true,
    });
  });

  it('opens nothing when no deal is selected, at any width', () => {
    for (const isBelowLg of [true, false]) {
      expect(resolveDealDetailMode({ ...base, hasSelectedDeal: false, isBelowLg })).toEqual({
        showInlineDetail: false,
        showOverlayDetail: false,
      });
    }
  });

  it('grid and pipeline views always use the pop-up', () => {
    for (const viewMode of ['grid', 'pipeline'] as const) {
      for (const isBelowLg of [true, false]) {
        expect(resolveDealDetailMode({ ...base, viewMode, isBelowLg })).toEqual({
          showInlineDetail: false,
          showOverlayDetail: true,
        });
      }
    }
  });

  it('timeline view opens neither, even below lg', () => {
    expect(resolveDealDetailMode({ ...base, viewMode: 'timeline', isBelowLg: true })).toEqual({
      showInlineDetail: false,
      showOverlayDetail: false,
    });
  });

  it('"Open details" from the inline pane promotes the deal to the pop-up', () => {
    expect(resolveDealDetailMode({ ...base, forcedOverlay: true })).toEqual({
      showInlineDetail: false,
      showOverlayDetail: true,
    });
  });

  it('milestones and duplicates screens suppress both', () => {
    expect(resolveDealDetailMode({ ...base, isBelowLg: true, showMilestones: true }).showOverlayDetail).toBe(false);
    expect(resolveDealDetailMode({ ...base, isBelowLg: true, showDuplicates: true }).showOverlayDetail).toBe(false);
  });
});
