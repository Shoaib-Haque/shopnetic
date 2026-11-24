import { afterEach, describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  Skeleton,
  Surface,
} from '../index';
import { shouldCloseSheet } from './drawer';

function Sheet() {
  const [open, setOpen] = useState(true);
  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger>Open</DrawerTrigger>
      <DrawerContent side="bottom" closeLabel="Close filters" aria-describedby={undefined}>
        <DrawerHeader>
          <DrawerTitle>Filters</DrawerTitle>
        </DrawerHeader>
        <p>Body</p>
      </DrawerContent>
    </Drawer>
  );
}

function mockReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: reduce && query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
        onchange: null,
        dispatchEvent: () => false,
      }) satisfies MediaQueryList,
  );
}

describe('Skeleton shimmer (plan/40 section 4.4)', () => {
  it('defaults to the pulse block (admin/seller unchanged)', () => {
    const { container } = render(<Skeleton className="h-4" />);
    const el = container.firstElementChild;
    expect(el?.className).toContain('animate-pulse');
    expect(el?.getAttribute('data-variant')).toBe('pulse');
  });

  it('uses the shimmer sweep class (static under RM via CSS)', () => {
    const { container } = render(<Skeleton variant="shimmer" className="h-4" />);
    const el = container.firstElementChild;
    expect(el?.className).toContain('sn-shimmer');
    expect(el?.className).not.toContain('animate-pulse');
    expect(el?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Surface interactive hover (plan/40 section 4.1)', () => {
  it('lifts only for a fine pointer and never under RM', () => {
    const { container } = render(<Surface variant="interactive">x</Surface>);
    const cls = container.firstElementChild?.className ?? '';
    expect(cls).toContain('pointer-fine:hover:shadow-2');
    expect(cls).toContain('motion-safe:pointer-fine:hover:-translate-y-0.5');
  });
});

describe('Drawer side="bottom" (plan/40 section 4.7)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('close rule: > 25% of the height or > 500 px/s', () => {
    expect(shouldCloseSheet(130, 0, 500)).toBe(true); // 26%
    expect(shouldCloseSheet(50, 0, 500)).toBe(false); // 10% → spring back
    expect(shouldCloseSheet(20, 800, 500)).toBe(true); // fling
    expect(shouldCloseSheet(125, 0, 500)).toBe(false); // exactly 25% stays
  });

  it('renders a dialog with a grab handle that closes on tap', () => {
    mockReducedMotion(false);
    render(<Sheet />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('data-side')).toBe('bottom');
    const handle = dialog.querySelector('[data-sheet-handle]');
    expect(handle?.getAttribute('aria-label')).toBe('Close filters');
    fireEvent.click(handle as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('RM: no drag, but the handle still works as a close button', () => {
    mockReducedMotion(true);
    render(<Sheet />);
    const handle = screen.getByRole('dialog').querySelector('[data-sheet-handle]');
    fireEvent.click(handle as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Escape still closes', () => {
    mockReducedMotion(false);
    render(<Sheet />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('handle tap closes the sheet even after a short drag that springs back (A4)', () => {
    mockReducedMotion(false);
    render(<Sheet />);
    const dialog = screen.getByRole('dialog');
    const handle = dialog.querySelector('[data-sheet-handle]');
    expect(handle).not.toBeNull();
    // Simulate pointerdown on handle container then short move that springs back
    const handleContainer = handle?.parentElement;
    if (handleContainer) {
      fireEvent.pointerDown(handleContainer, { clientY: 100 });
      fireEvent.pointerMove(handleContainer, { clientY: 105 });
      fireEvent.pointerUp(handleContainer);
    }
    // Now tapping the handle must close the dialog (draggedRef must be false)
    fireEvent.click(handle as Element);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
