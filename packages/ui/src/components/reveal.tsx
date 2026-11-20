'use client';

import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface RevealProps extends HTMLAttributes<HTMLDivElement> {
  /** Reveal once and stop observing (default). `false` hides again when it leaves the viewport. */
  once?: boolean;
  /** Share of the element that must be visible (default 15%, plan/40 section 4.6). */
  threshold?: number;
  children: ReactNode;
}

/**
 * Reveal container (plan/40 section 4.6): fades in (opacity 0→1, translateY 8px→0,
 * `duration-slow ease-out-soft`) the first time 15% of it is in view.
 *
 * Server and first client render are identical (no hydration mismatch). Reduced
 * motion is handled in CSS (`motion-reduce:` keeps it visible, no transition);
 * without IntersectionObserver it shows immediately.
 */
export function Reveal({
  once = true,
  threshold = 0.15,
  children,
  className,
  ...props
}: RevealProps) {
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (once) observer.disconnect();
          } else if (!once) {
            setVisible(false);
          }
        }
      },
      { threshold },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [once, threshold]);

  return (
    <div
      ref={ref}
      data-visible={visible}
      className={cn(
        'transition-[opacity,transform] duration-slow ease-out-soft motion-reduce:transform-none motion-reduce:opacity-100 motion-reduce:transition-none',
        visible ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
