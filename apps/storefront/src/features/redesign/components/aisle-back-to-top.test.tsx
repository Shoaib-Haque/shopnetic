import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AisleBackToTop } from './aisle-back-to-top';

const show = () => render(<AisleBackToTop label="Back to top" />);

describe('AisleBackToTop (plan/54 M8)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  it('stays hidden until scrolled past two screens, then scrolls to top on click', () => {
    show();
    expect(screen.queryByRole('button', { name: 'Back to top' })).toBeNull();

    Object.defineProperty(window, 'scrollY', { value: 1600, writable: true, configurable: true });
    fireEvent.scroll(window);
    expect(screen.queryByRole('button', { name: 'Back to top' })).toBeNull();

    Object.defineProperty(window, 'scrollY', { value: 1601, writable: true, configurable: true });
    fireEvent.scroll(window);
    const btn = screen.getByRole('button', { name: 'Back to top' });
    fireEvent.click(btn);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });
});
