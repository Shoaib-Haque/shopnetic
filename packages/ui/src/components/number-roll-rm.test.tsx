import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

// Must be stubbed before framer-motion first reads it (it caches per process).
vi.stubGlobal('matchMedia', (q: string) => ({
  matches: q.includes('reduce'),
  media: q,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
  addListener: () => undefined,
  removeListener: () => undefined,
  onchange: null,
  dispatchEvent: () => false,
}));

const { NumberRoll } = await import('./number-roll');

describe('NumberRoll with reduced motion (plan/40 section 4.5)', () => {
  it('renders plain text and jumps straight to the final value', () => {
    const { container, rerender } = render(<NumberRoll value={1} format={String} />);
    rerender(<NumberRoll value={2} format={String} />);
    const hidden = container.querySelector('[aria-hidden="true"]');
    expect(hidden?.textContent).toBe('2');
    expect(hidden?.querySelector('span')).toBeNull();
    expect(container.querySelector('.sr-only')?.textContent).toBe('2');
  });
});
