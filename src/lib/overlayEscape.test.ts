import { describe, it, expect, afterEach } from 'vitest';
import { hasOpenNestedLayer, shouldOverlayIgnoreEscape } from './overlayEscape';

afterEach(() => { document.body.innerHTML = ''; });

describe('deal pop-up Escape handling', () => {
  it('closes when only the pop-up itself is open', () => {
    document.body.innerHTML = '<div role="dialog" data-overlay-root=""></div>';
    expect(hasOpenNestedLayer()).toBe(false);
    expect(shouldOverlayIgnoreEscape({ defaultPrevented: false })).toBe(false);
  });

  it('is ignored when another layer already handled the key', () => {
    expect(shouldOverlayIgnoreEscape({ defaultPrevented: true })).toBe(true);
  });

  it('is ignored while a nested dialog or alert dialog is open', () => {
    document.body.innerHTML = '<div role="dialog" data-overlay-root=""></div><div role="dialog" data-state="open"></div>';
    expect(hasOpenNestedLayer()).toBe(true);
    document.body.innerHTML = '<div role="alertdialog" data-state="open"></div>';
    expect(hasOpenNestedLayer()).toBe(true);
  });

  it('is ignored while a popover, dropdown or select is open', () => {
    document.body.innerHTML = '<div data-radix-popper-content-wrapper=""><div role="menu" data-state="open"></div></div>';
    expect(hasOpenNestedLayer()).toBe(true);
  });

  it('does not count a force-mounted closed popover or a hover tooltip', () => {
    document.body.innerHTML =
      '<div data-radix-popper-content-wrapper=""><div data-state="closed" class="hidden"></div></div>' +
      '<div data-radix-popper-content-wrapper=""><div data-state="delayed-open"><span role="tooltip">Tip</span></div></div>';
    expect(hasOpenNestedLayer()).toBe(false);
  });
});
