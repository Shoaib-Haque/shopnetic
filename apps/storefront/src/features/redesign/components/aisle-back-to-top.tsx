'use client';

import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Round "Back to top" button for long listing pages (plan/54 SR-D21 M8).
 * Appears only after scrolling past two viewport heights. Never mounted on pages with
 * a sticky bottom buy bar (PDP, cart, checkout). The footer link always stays.
 */
export function AisleBackToTop({ label }: { label: string }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const update = () => {
      setVisible(window.scrollY > window.innerHeight * 2);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  if (!visible) return null;

  const scrollUp = () => {
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <button
      type="button"
      onClick={scrollUp}
      aria-label={label}
      title={label}
      className="aisle-top-fab"
    >
      <ArrowUp className="size-5" aria-hidden="true" />
    </button>
  );
}
