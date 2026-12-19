import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useMediaQuery } from './useMediaQuery';

const original = window.matchMedia;
afterEach(() => { window.matchMedia = original; });

function installMatchMedia(initial: boolean) {
  let matches = initial;
  const listeners = new Set<() => void>();
  window.matchMedia = vi.fn((query: string) => ({
    get matches() { return matches; },
    media: query,
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  })) as unknown as typeof window.matchMedia;
  return {
    set(next: boolean) { matches = next; listeners.forEach((cb) => cb()); },
    listenerCount: () => listeners.size,
  };
}

describe('useMediaQuery', () => {
  it('returns the current match and follows viewport changes', () => {
    const mq = installMatchMedia(true);
    const { result, unmount } = renderHook(() => useMediaQuery('(min-width: 1024px)'));
    expect(result.current).toBe(true);
    act(() => mq.set(false));
    expect(result.current).toBe(false);
    unmount();
    expect(mq.listenerCount()).toBe(0);
  });
});
