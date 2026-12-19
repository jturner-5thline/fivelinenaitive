import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Deal } from '@/types/deal';

vi.mock('@/lib/lazyDealDetail', () => ({
  loadDealDetail: () => Promise.resolve({ default: () => <div>deal body</div> }),
  preloadDealDetail: () => {},
}));

import { NaitiveDealOverlay } from './NaitiveDealOverlay';

const deal = { id: 'd1', company: 'Acme', stage: 's1' } as unknown as Deal;

function renderOverlay(onClose: () => void) {
  return render(
    <MemoryRouter initialEntries={['/deals?deal=d1']}>
      <NaitiveDealOverlay
        deal={deal}
        orderedDeals={[deal]}
        stages={[]}
        onClose={onClose}
        onNavigate={() => {}}
        onStageChange={() => {}}
      />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-test-layer]').forEach((n) => n.remove());
});

describe('NaitiveDealOverlay Escape key', () => {
  it('closes the pop-up when nothing is open on top of it', async () => {
    const onClose = vi.fn();
    renderOverlay(onClose);
    expect(screen.getByRole('dialog', { name: 'Deal details for Acme' })).toHaveAttribute('data-overlay-root');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('leaves the pop-up open while a nested dialog is open, then closes on the next Esc', async () => {
    const onClose = vi.fn();
    renderOverlay(onClose);
    const nested = document.createElement('div');
    nested.setAttribute('role', 'dialog');
    nested.setAttribute('data-state', 'open');
    nested.setAttribute('data-test-layer', '');
    document.body.appendChild(nested);

    fireEvent.keyDown(window, { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 200));
    expect(onClose).not.toHaveBeenCalled();

    nested.remove();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('leaves the pop-up open while a dropdown or select is open', async () => {
    const onClose = vi.fn();
    renderOverlay(onClose);
    const wrapper = document.createElement('div');
    wrapper.setAttribute('data-radix-popper-content-wrapper', '');
    wrapper.setAttribute('data-test-layer', '');
    wrapper.innerHTML = '<div role="menu" data-state="open"></div>';
    document.body.appendChild(wrapper);
    fireEvent.keyDown(window, { key: 'Escape' });
    await new Promise((r) => setTimeout(r, 200));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores an Esc that an inner layer already handled', async () => {
    const onClose = vi.fn();
    renderOverlay(onClose);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);
    await new Promise((r) => setTimeout(r, 200));
    expect(onClose).not.toHaveBeenCalled();
  });
});
