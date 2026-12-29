import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRouterTransitionStart } from '@/instrumentation-client';

const nav = vi.hoisted(() => ({ pathname: '/en' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
}));

import { AislePageLine } from './aisle-page-line';

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const go = (url: string) => act(() => onRouterTransitionStart(url));

describe('AislePageLine (plan/54 A77)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    nav.pathname = '/en';
    window.history.replaceState(null, '', '/en');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows only when the next page needs more than 150 ms, and goes with the new page', () => {
    const { container, rerender } = render(<AislePageLine />);
    const line = () => container.querySelector('.aisle-line');
    go('/en/cart');
    wait(140);
    expect(line()).toBeNull();
    wait(20);
    expect(line()).not.toBeNull();
    nav.pathname = '/en/cart';
    rerender(<AislePageLine />);
    expect(line()).toBeNull();

    go('/en/search');
    wait(100);
    nav.pathname = '/en/search';
    rerender(<AislePageLine />);
    wait(1000);
    expect(line()).toBeNull();
  });

  it('a jump inside the page shows nothing; a load that never ends gives up', () => {
    const { container } = render(<AislePageLine />);
    go('/en#main');
    wait(500);
    expect(container.querySelector('.aisle-line')).toBeNull();
    go('/en/cart');
    wait(500);
    expect(container.querySelector('.aisle-line')).not.toBeNull();
    wait(15_000);
    expect(container.querySelector('.aisle-line')).toBeNull();
  });
});
