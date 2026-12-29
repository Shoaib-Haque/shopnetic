'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { PAGE_LOAD_STARTED_EVENT } from '../page-line-event';

/** A page that is there sooner shows nothing. */
const SHOW_AFTER_MS = 150;
/** A navigation that never ends (the server sent us back here) must not leave the line on. */
const GIVE_UP_MS = 15_000;

/** Thin line at the top while the next page loads (plan/54 SR-D21 M5). */
export function AislePageLine() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [visible, setVisible] = useState(false);
  const timers = useRef<number[]>([]);

  const end = useCallback(() => {
    timers.current.forEach((id) => window.clearTimeout(id));
    timers.current = [];
    setVisible(false);
  }, []);

  useEffect(() => {
    // Next sends the event inside its own transition, which holds back every state change until the
    // new page is there. Only a timer is outside of it.
    const start = () => {
      timers.current.forEach((id) => window.clearTimeout(id));
      timers.current = [
        window.setTimeout(() => setVisible(true), SHOW_AFTER_MS),
        window.setTimeout(end, GIVE_UP_MS),
      ];
    };
    window.addEventListener(PAGE_LOAD_STARTED_EVENT, start);
    return () => {
      window.removeEventListener(PAGE_LOAD_STARTED_EVENT, start);
      end();
    };
  }, [end]);

  // The new address is on screen.
  useEffect(() => end(), [pathname, search, end]);

  return visible ? <div className="aisle-line" aria-hidden="true" /> : null;
}
