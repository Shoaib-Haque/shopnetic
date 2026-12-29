import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closesPanel, useSwipeClose } from './use-swipe-close';

const onClose = vi.fn();

function Panel({ side }: { side: 'left' | 'right' }) {
  return (
    <div data-testid="panel" {...useSwipeClose(side, onClose)}>
      <p>text</p>
      <div data-testid="row" style={{ overflowX: 'auto' }}>
        <span>chip</span>
      </div>
    </div>
  );
}

function swipe(el: Element, dx: number, dy = 0) {
  const at = (x: number, y: number) => [{ clientX: x, clientY: y }];
  fireEvent.touchStart(el, { touches: at(200, 200) });
  fireEvent.touchMove(el, { touches: at(200 + dx, 200 + dy) });
  fireEvent.touchEnd(el, { touches: [], changedTouches: at(200 + dx, 200 + dy) });
}

describe('useSwipeClose (plan/54 A81)', () => {
  beforeEach(() => {
    onClose.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('closes towards its own edge only', () => {
    render(<Panel side="right" />);
    swipe(screen.getByText('text'), -150);
    vi.runAllTimers();
    expect(onClose).not.toHaveBeenCalled();
    swipe(screen.getByText('text'), 150);
    vi.runAllTimers();
    expect(onClose).toHaveBeenCalledOnce();
    cleanup();
    render(<Panel side="left" />);
    swipe(screen.getByText('text'), -150);
    vi.runAllTimers();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('scrolling down does not move it', () => {
    render(<Panel side="right" />);
    swipe(screen.getByText('text'), 100, 160);
    vi.runAllTimers();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('panel').style.translate).toBe('');
  });

  it('a row that scrolls sideways keeps the gesture', () => {
    render(<Panel side="right" />);
    const row = screen.getByTestId('row');
    Object.defineProperty(row, 'scrollWidth', { value: 600 });
    Object.defineProperty(row, 'clientWidth', { value: 300 });
    swipe(screen.getByText('chip'), 150);
    vi.runAllTimers();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a short slow move goes back, a flick closes', () => {
    expect(closesPanel(60, 600, 300)).toBe(false);
    expect(closesPanel(60, 80, 300)).toBe(true);
    expect(closesPanel(20, 10, 300)).toBe(false);
    expect(closesPanel(100, 2000, 300)).toBe(true);
  });
});
