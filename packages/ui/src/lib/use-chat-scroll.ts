'use client';

import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

const NEAR_BOTTOM_PX = 80;

interface ChatScrollOptions {
  /** Changes when another conversation is shown. */
  conversationId: string | null;
  firstId: string | null;
  lastId: string | null;
  lastIsMine: boolean;
}

/**
 * Keeps a chat where the reader expects it: opens at the newest message, follows new ones unless
 * the reader scrolled up, and stays on the same message when older ones are added above.
 */
export function useChatScroll({ conversationId, firstId, lastId, lastIsMine }: ChatScrollOptions): {
  ref: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onLoadCapture: () => void;
} {
  const ref = useRef<HTMLDivElement | null>(null);
  const nearBottom = useRef(true);
  const shown = useRef<{
    conversationId: string | null;
    firstId: string | null;
    lastId: string | null;
    height: number;
  }>({ conversationId: null, firstId: null, lastId: null, height: 0 });

  const onScroll = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
    shown.current.height = el.scrollHeight;
  }, []);

  // A picture has no height until it is loaded.
  const onLoadCapture = useCallback(() => {
    const el = ref.current;
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const before = shown.current;
    const opened = before.conversationId !== conversationId || before.lastId === null;
    if (opened) {
      el.scrollTop = el.scrollHeight;
      nearBottom.current = true;
    } else if (before.lastId !== lastId) {
      if (lastIsMine || nearBottom.current) el.scrollTop = el.scrollHeight;
    } else if (before.firstId !== firstId) {
      el.scrollTop += el.scrollHeight - before.height;
    }
    shown.current = { conversationId, firstId, lastId, height: el.scrollHeight };
  }, [conversationId, firstId, lastId, lastIsMine]);

  return { ref, onScroll, onLoadCapture };
}
