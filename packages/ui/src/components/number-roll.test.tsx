import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { NumberRoll } from './number-roll';

const usd = (n: number) => `$${(n / 100).toFixed(2)}`;

function reducedMotion(on: boolean) {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: on && q.includes('reduce'),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    onchange: null,
    dispatchEvent: () => false,
  }));
}

describe('NumberRoll (plan/40 section 4.5)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('announces only the final value; animated digits are aria-hidden', () => {
    reducedMotion(false);
    const { container, rerender } = render(<NumberRoll value={999} format={usd} />);
    expect(container.querySelector('.sr-only')?.textContent).toBe('$9.99');
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('$9.99');
    rerender(<NumberRoll value={1099} format={usd} />);
    expect(container.querySelector('.sr-only')?.textContent).toBe('$10.99');
    expect(container.querySelector('[data-number-roll]')?.className).toContain('tabular-nums');
  });

  it('keys digit slots from the right, so unchanged cents keep their element', () => {
    reducedMotion(false);
    const { container, rerender } = render(<NumberRoll value={999} format={usd} />);
    const centsBefore = [...container.querySelectorAll('[aria-hidden="true"] > span')].at(-1);
    rerender(<NumberRoll value={1099} format={usd} />);
    const centsAfter = [...container.querySelectorAll('[aria-hidden="true"] > span')].at(-1);
    expect(centsAfter).toBe(centsBefore);
  });
});
// Reduced-motion path: number-roll-rm.test.tsx (framer caches the media query
// per process, and Vitest isolates per file).
