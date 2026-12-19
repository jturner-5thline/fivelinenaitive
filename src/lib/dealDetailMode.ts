/** Tailwind `lg` breakpoint — the inline deal pane on the Deals page is `hidden lg:flex`. */
export const DEALS_LG_QUERY = '(min-width: 1024px)';

export interface DealDetailModeInput {
  hasSelectedDeal: boolean;
  viewMode: 'grid' | 'list' | 'pipeline' | 'timeline';
  showMilestones: boolean;
  showDuplicates: boolean;
  /** The user promoted this deal from the inline pane to the full pop-up. */
  forcedOverlay: boolean;
  /** Viewport is narrower than the `lg` breakpoint. */
  isBelowLg: boolean;
}

/**
 * Decides how the selected deal (`?deal=<id>`) is shown on the Deals page.
 * List view uses the inline side pane on wide screens; that pane does not
 * exist below `lg`, so narrow screens get the full pop-up instead.
 */
export function resolveDealDetailMode(input: DealDetailModeInput): {
  showInlineDetail: boolean;
  showOverlayDetail: boolean;
} {
  const { hasSelectedDeal, viewMode, showMilestones, showDuplicates, forcedOverlay, isBelowLg } = input;
  const available = hasSelectedDeal && !showMilestones && !showDuplicates;
  const listOnSmallScreen = viewMode === 'list' && isBelowLg;
  return {
    showInlineDetail: available && viewMode === 'list' && !forcedOverlay && !isBelowLg,
    showOverlayDetail:
      available && (viewMode === 'grid' || viewMode === 'pipeline' || forcedOverlay || listOnSmallScreen),
  };
}
