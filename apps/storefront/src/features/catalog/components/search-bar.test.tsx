import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import catalogMessages from '../../../../messages/en/catalog.json';
import commonMessages from '../../../../messages/en/common.json';
import { SearchBar } from './search-bar';

const messages = { ...commonMessages, ...catalogMessages };

// Mock router
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/en',
  useSearchParams: () => new URLSearchParams(),
}));

function wrap(ui: React.ReactElement) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={messages}>
      {ui}
    </NextIntlClientProvider>
  );
}

describe('SearchBar Shortcut guards (M5)', () => {
  beforeEach(() => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    cleanup();
  });

  it('does NOT steal focus when user presses / or Ctrl+K or Cmd+K inside an input or textarea', () => {
    const { container } = render(
      wrap(
        <div>
          <SearchBar locale="en" scopes={[]} />
          <input data-testid="outside-input" type="text" />
          <textarea data-testid="outside-textarea" />
        </div>,
      ),
    );

    // In jsdom offsetParent is null by default. Mock offsetParent so the search input is
    // treated as visible, ensuring the shortcut handler does NOT return early on offsetParent,
    // but genuinely tests the isTypingTarget activeElement guard.
    const searchInputs = container.querySelectorAll<HTMLInputElement>('input[name="q"]');
    for (const input of searchInputs) {
      Object.defineProperty(input, 'offsetParent', {
        value: document.body,
        configurable: true,
      });
    }

    const outsideInput = screen.getByTestId('outside-input') as HTMLInputElement;
    outsideInput.focus();
    expect(document.activeElement).toBe(outsideInput);

    // Press "/" while typing in outside input
    fireEvent.keyDown(document, { key: '/' });
    expect(document.activeElement).toBe(outsideInput);

    // Press "Ctrl+K" while typing in outside input
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(outsideInput);

    // Press "Cmd+K" while typing in outside input
    fireEvent.keyDown(document, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(outsideInput);

    const outsideTextarea = screen.getByTestId('outside-textarea') as HTMLTextAreaElement;
    outsideTextarea.focus();
    expect(document.activeElement).toBe(outsideTextarea);

    // Press "Ctrl+K" while typing in textarea
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(outsideTextarea);
  });

  it('focuses search input when pressing / or Ctrl+K from non-typing element', () => {
    const { container } = render(
      wrap(
        <div>
          <SearchBar locale="en" scopes={[]} />
          <button data-testid="outside-btn">Button</button>
        </div>,
      ),
    );

    const outsideBtn = screen.getByTestId('outside-btn');
    outsideBtn.focus();

    // Select the search input specifically
    const searchInputs = container.querySelectorAll<HTMLInputElement>('input[name="q"]');
    const searchInput = searchInputs[0]!;
    // In jsdom offsetParent is null by default; mock it so input is treated as visible
    Object.defineProperty(searchInput, 'offsetParent', {
      value: document.body,
      configurable: true,
    });

    // Press "/" from outside non-typing element
    fireEvent.keyDown(document, { key: '/' });
    expect(document.activeElement).toBe(searchInput);

    // Return focus to outside button
    outsideBtn.focus();
    expect(document.activeElement).toBe(outsideBtn);

    // Press "Ctrl+K" from outside non-typing element
    fireEvent.keyDown(document, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(searchInput);
  });

  it('ignores keydown events without a key (browser autofill) instead of throwing', () => {
    const { container } = render(wrap(<SearchBar locale="en" scopes={[]} />));
    for (const input of container.querySelectorAll<HTMLInputElement>('input[name="q"]')) {
      Object.defineProperty(input, 'offsetParent', { value: document.body, configurable: true });
    }
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => {
      errors.push(e.error);
      e.preventDefault();
    };
    window.addEventListener('error', onError);
    // Autofill dispatches a plain Event named "keydown": no `key` at all.
    document.dispatchEvent(new Event('keydown'));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });
});
