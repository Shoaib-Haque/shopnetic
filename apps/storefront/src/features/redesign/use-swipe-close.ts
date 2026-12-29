'use client';

import { useMemo, useRef, type TouchEvent } from 'react';

/** Part of the panel width after which letting go closes it. */
const CLOSE_DISTANCE = 0.3;
/** px per ms: a quick flick closes after a short way too. */
const CLOSE_VELOCITY = 0.5;
const FLICK_MIN_PX = 40;
/** Before this the finger may still want to scroll up and down. */
const SLOP_PX = 10;
const SLIDE_MS = 180;

/** Pure close rule; `travel` counts towards the edge the panel came from. */
export function closesPanel(travel: number, ms: number, width: number): boolean {
  if (travel > width * CLOSE_DISTANCE) return true;
  return travel > FLICK_MIN_PX && travel / Math.max(1, ms) > CLOSE_VELOCITY;
}

/** Something under the finger that scrolls sideways itself keeps the gesture. */
function scrollsSideways(target: EventTarget, panel: Element): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== panel) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

interface Swipe {
  x: number;
  y: number;
  at: number;
  /** `null` until the direction is clear. */
  sideways: boolean | null;
}

/**
 * Swipe a side panel back to its edge to close it (plan/54 SR-D21 M11). Touch only, an extra to the
 * close button. The panel needs `touch-pan-y`, so the browser leaves the sideways move to us.
 */
export function useSwipeClose(side: 'left' | 'right', onClose: () => void) {
  const swipe = useRef<Swipe | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  return useMemo(() => {
    const sign = side === 'right' ? 1 : -1;
    const travelOf = (s: Swipe, x: number) => Math.max(0, (x - s.x) * sign);
    const back = (panel: HTMLElement, animated: boolean) => {
      panel.style.transition = animated ? `translate ${SLIDE_MS}ms ease-out` : '';
      panel.style.translate = '';
    };

    return {
      onTouchStart(e: TouchEvent<HTMLElement>) {
        const touch = e.touches[0];
        const only = e.touches.length === 1 && touch;
        if (!only || scrollsSideways(e.target, e.currentTarget)) {
          if (swipe.current?.sideways) back(e.currentTarget, false);
          swipe.current = null;
          return;
        }
        swipe.current = { x: only.clientX, y: only.clientY, at: e.timeStamp, sideways: null };
      },
      onTouchMove(e: TouchEvent<HTMLElement>) {
        const s = swipe.current;
        const touch = e.touches[0];
        if (!s || !touch) return;
        if (s.sideways === null) {
          const dx = Math.abs(touch.clientX - s.x);
          const dy = Math.abs(touch.clientY - s.y);
          if (Math.max(dx, dy) < SLOP_PX) return;
          s.sideways = dx > dy;
        }
        if (!s.sideways) return;
        e.currentTarget.style.transition = 'none';
        e.currentTarget.style.translate = `${travelOf(s, touch.clientX) * sign}px 0`;
      },
      onTouchEnd(e: TouchEvent<HTMLElement>) {
        const s = swipe.current;
        const touch = e.changedTouches[0];
        swipe.current = null;
        if (!s?.sideways || !touch) return;
        const panel = e.currentTarget;
        const width = panel.offsetWidth;
        const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (!closesPanel(travelOf(s, touch.clientX), e.timeStamp - s.at, width)) {
          back(panel, !still);
          return;
        }
        if (still) {
          close.current();
          return;
        }
        panel.style.transition = `translate ${SLIDE_MS}ms ease-out`;
        panel.style.translate = `${width * sign}px 0`;
        window.setTimeout(() => close.current(), SLIDE_MS);
      },
      onTouchCancel(e: TouchEvent<HTMLElement>) {
        if (swipe.current?.sideways) back(e.currentTarget, false);
        swipe.current = null;
      },
    };
  }, [side]);
}
