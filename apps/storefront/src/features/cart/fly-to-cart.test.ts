import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findCartTarget, flyToCart } from './fly-to-cart';

const rect = (x: number, y: number, w: number, h: number) => new DOMRect(x, y, w, h);

function setup({ cartTop = 10 }: { cartTop?: number } = {}) {
  document.body.innerHTML = `<a data-cart-target></a><img id="src" src="/p.jpg" />`;
  const cart = document.querySelector<HTMLElement>('[data-cart-target]')!;
  const img = document.querySelector<HTMLImageElement>('#src')!;
  cart.getBoundingClientRect = () => rect(900, cartTop, 44, 44);
  img.getBoundingClientRect = () => rect(100, 200, 400, 400);
  return { img };
}

function mockMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('reduce') }));
}

describe('flyToCart (plan/40 section 6.4)', () => {
  let finish: () => void = () => undefined;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
    // jsdom has no Web Animations API; give it one whose end we control.
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      writable: true,
      value: vi.fn(() => ({
        finished: new Promise<void>((r) => {
          finish = r;
        }),
      })),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  it('flies an aria-hidden, non-interactive 48px clone and removes it at the end', async () => {
    mockMotion(false);
    const { img } = setup();
    const done = flyToCart(img);
    const clone = document.querySelector<HTMLImageElement>('[data-fly-to-cart]');
    expect(clone?.getAttribute('aria-hidden')).toBe('true');
    expect(clone?.style.pointerEvents).toBe('none');
    expect(clone?.style.width).toBe('48px');
    finish();
    await done;
    expect(document.querySelector('[data-fly-to-cart]')).toBeNull();
  });

  it('reduced motion: no flight, resolves at once', async () => {
    mockMotion(true);
    const { img } = setup();
    await flyToCart(img);
    expect(document.querySelector('[data-fly-to-cart]')).toBeNull();
    expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
  });

  it('cart icon scrolled off-screen: no flight', async () => {
    mockMotion(false);
    const { img } = setup({ cartTop: -200 });
    expect(findCartTarget()).toBeNull();
    await flyToCart(img);
    expect(document.querySelector('[data-fly-to-cart]')).toBeNull();
  });

  it('never waits on a stalled animation (resolves by the time cap)', async () => {
    vi.useFakeTimers();
    mockMotion(false);
    const { img } = setup();
    const done = flyToCart(img);
    vi.advanceTimersByTime(500);
    await done;
    expect(document.querySelector('[data-fly-to-cart]')).toBeNull();
    vi.useRealTimers();
  });
});
