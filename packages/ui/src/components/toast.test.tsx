import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notify, toast, Toaster } from './toast';

/** In small steps: sonner sets its next timer only after React has drawn the last change. */
const wait = async (ms: number) => {
  for (let i = 0; i < ms; i += 50) await act(() => vi.advanceTimersByTimeAsync(50));
};
const box = (text: string) => {
  const el = screen.getByText(text).closest('[role="status"]');
  if (!(el instanceof HTMLElement)) throw new Error('no toast');
  return el;
};
const item = (text: string) => box(text).closest('[data-sonner-toast]') ?? box(text);
const bar = (text: string) => box(text).querySelector<HTMLElement>('[aria-hidden]:last-child');

describe('toast time (plan/54 A82)', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'Date', 'requestAnimationFrame'],
    });
    render(<Toaster />);
  });
  afterEach(() => {
    toast.dismiss();
    cleanup();
    vi.useRealTimers();
  });

  it('goes away after its time', async () => {
    act(() => notify.info('Short'));
    await wait(2900);
    expect(screen.queryByText('Short')).not.toBeNull();
    await wait(600);
    expect(screen.queryByText('Short')).toBeNull();
  });

  it('bar and message wait while the pointer is on it, then use the time that was left', async () => {
    act(() => notify.info('Held'));
    await wait(2000);
    fireEvent.pointerEnter(item('Held'));
    expect(bar('Held')?.style.animationPlayState).toBe('paused');
    await wait(10_000);
    expect(screen.queryByText('Held')).not.toBeNull();
    fireEvent.pointerLeave(item('Held'));
    expect(bar('Held')?.style.animationPlayState).toBe('running');
    await wait(800);
    expect(screen.queryByText('Held')).not.toBeNull();
    await wait(700);
    expect(screen.queryByText('Held')).toBeNull();
  });

  it('waits while Undo has the focus, and Undo still works', async () => {
    const onUndo = vi.fn();
    act(() => notify.undo('Removed', { onUndo, ms: 1000 }));
    await wait(100);
    act(() => screen.getByRole('button', { name: 'Undo' }).focus());
    await wait(10_000);
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await wait(500);
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.queryByText('Removed')).toBeNull();
  });

  it('a second undo message starts a full window', async () => {
    act(() => notify.undo('First', { onUndo: vi.fn(), ms: 1000 }));
    await wait(900);
    act(() => notify.undo('Second', { onUndo: vi.fn(), ms: 1000 }));
    await wait(900);
    expect(screen.queryByText('Second')).not.toBeNull();
    await wait(700);
    expect(screen.queryByText('Second')).toBeNull();
  });
});
