/** Marks the deal pop-up's own root so it is not mistaken for a nested dialog. */
export const OVERLAY_ROOT_ATTR = 'data-overlay-root';

const NESTED_DIALOG_SELECTOR =
  `[role="dialog"][data-state="open"]:not([${OVERLAY_ROOT_ATTR}]), [role="alertdialog"][data-state="open"]`;
const POPPER_SELECTOR = '[data-radix-popper-content-wrapper]';

/**
 * True when a dialog, popover, dropdown or select is open on top of the deal
 * pop-up. Force-mounted but closed popovers and hover tooltips do not count.
 */
export function hasOpenNestedLayer(doc: Document = document): boolean {
  if (doc.querySelector(NESTED_DIALOG_SELECTOR)) return true;
  const wrappers = Array.from(doc.querySelectorAll<HTMLElement>(POPPER_SELECTOR));
  return wrappers.some((wrapper) => {
    const content = wrapper.firstElementChild as HTMLElement | null;
    if (!content) return false;
    if (content.getAttribute('data-state') === 'closed') return false;
    if (content.querySelector('[role="tooltip"]')) return false;
    return true;
  });
}

/** Escape should close only the innermost layer: skip when another layer handled or owns it. */
export function shouldOverlayIgnoreEscape(event: Pick<KeyboardEvent, 'defaultPrevented'>, doc: Document = document): boolean {
  return event.defaultPrevented || hasOpenNestedLayer(doc);
}
