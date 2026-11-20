'use client';

import { useEffect, useRef } from 'react';
import { AnimatePresence, LazyMotion, domAnimation, m, useReducedMotion } from 'framer-motion';
import { cn } from '../lib/cn';

export interface NumberRollProps {
  /** The number (minor units for money; a plain count for badges). */
  value: number;
  /** Formats the value for display, e.g. `(n) => formatMoney(n, 'USD', locale)`. */
  format: (n: number) => string;
  className?: string;
}

const ENTER = { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] } as const;
const EXIT = { duration: 0.15, ease: [0.4, 0, 1, 1] } as const;

/**
 * Animated number (plan/40 section 4.5). When the value changes, each changed
 * digit rolls vertically (up when the value grows, down when it shrinks) and
 * unchanged digits stay still. Slots are keyed from the right, so "$9.99" →
 * "$10.99" keeps the cents still. Tabular figures keep the width steady.
 *
 * A11y: the formatted final value is in an `sr-only` span; the animated digits
 * are `aria-hidden`. Reduced motion or first render: no animation.
 */
export function NumberRoll({ value, format, className }: NumberRollProps) {
  const reduce = useReducedMotion() ?? false;
  const text = format(value);
  const prev = useRef(value);
  const dir = value >= prev.current ? 1 : -1;
  useEffect(() => {
    prev.current = value;
  }, [value]);

  const chars = [...text];

  return (
    <span className={cn('relative inline-flex tabular-nums', className)} data-number-roll="">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="inline-flex">
        {reduce ? (
          text
        ) : (
          <LazyMotion features={domAnimation} strict={false}>
            {chars.map((ch, i) => {
              const slot = chars.length - i; // position from the right
              if (!/\d/.test(ch)) return <span key={`c${slot}-${ch}`}>{ch}</span>;
              return (
                <span key={`d${slot}`} className="relative inline-block overflow-hidden">
                  <AnimatePresence initial={false} mode="popLayout">
                    <m.span
                      key={ch}
                      className="inline-block"
                      initial={{ y: dir > 0 ? '100%' : '-100%', opacity: 0 }}
                      animate={{ y: '0%', opacity: 1, transition: ENTER }}
                      exit={{ y: dir > 0 ? '-100%' : '100%', opacity: 0, transition: EXIT }}
                    >
                      {ch}
                    </m.span>
                  </AnimatePresence>
                </span>
              );
            })}
          </LazyMotion>
        )}
      </span>
    </span>
  );
}
