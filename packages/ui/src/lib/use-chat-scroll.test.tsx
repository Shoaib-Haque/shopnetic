import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useChatScroll } from './use-chat-scroll';

function Chat({ lastId }: { lastId: string }) {
  const { ref, onScroll, onLoadCapture } = useChatScroll({
    conversationId: 'a',
    firstId: 'm1',
    lastId,
    lastIsMine: false,
  });
  return <div ref={ref} role="log" onScroll={onScroll} onLoadCapture={onLoadCapture} />;
}

/** jsdom has no layout: give the pane real numbers. */
function layout(el: HTMLElement, scrollHeight: number) {
  let top = el.scrollTop;
  Object.defineProperties(el, {
    clientHeight: { configurable: true, value: 400 },
    scrollHeight: { configurable: true, value: scrollHeight },
    scrollTop: {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = Math.max(0, Math.min(v, scrollHeight - 400));
      },
    },
  });
}

describe('useChatScroll', () => {
  afterEach(cleanup);

  it('stays at the end when a picture grows before the first scroll event', () => {
    render(<Chat lastId="m2" />);
    const log = screen.getByRole('log');
    layout(log, 1000);
    log.scrollTop = 600;
    fireEvent.scroll(log);
    layout(log, 1200);
    fireEvent.scroll(log);
    fireEvent.load(log);
    expect(log.scrollTop).toBe(800);
  });

  it('leaves a reader who scrolled up where they are', () => {
    const view = render(<Chat lastId="m2" />);
    const log = screen.getByRole('log');
    layout(log, 1200);
    log.scrollTop = 800;
    fireEvent.scroll(log);
    log.scrollTop = 200;
    fireEvent.scroll(log);
    fireEvent.load(log);
    view.rerender(<Chat lastId="m3" />);
    expect(log.scrollTop).toBe(200);
  });
});
