'use client';

import { useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { AnimatePresence, LazyMotion, domMax, m, useReducedMotion } from '@shopnetic/ui/motion';
import { cn } from '@shopnetic/ui';
import type { FilterChip } from './filter-chips';

interface FilterChipsRowProps {
  chips: (FilterChip & { removeLabel: string })[];
  clearAll: { href: string; label: string };
  label: string;
  className?: string;
}

const ENTER = { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] } as const;
const EXIT = { duration: 0.15, ease: [0.4, 0, 1, 1] } as const;

/**
 * Active-filter chips (plan/40 section 6.5). Rendered outside the listing's
 * keyed Suspense, so it survives a filter change: a removed chip fades/scales
 * out at once (optimistic, before the server answers), the rest slide into
 * place with `layout`, and the fixed 40px min-height keeps the grid's top edge
 * still. Chips are plain links: without JS they still navigate.
 */
export function FilterChipsRow({ chips, clearAll, label, className }: FilterChipsRowProps) {
  const reduce = useReducedMotion() ?? false;
  // Keys clicked but not yet confirmed by the server; a stale entry is harmless
  // because the server's next chip list no longer contains it.
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [prevChips, setPrevChips] = useState(chips);
  if (prevChips !== chips) {
    setPrevChips(chips);
    setRemoving(new Set());
  }

  const visible = chips.filter((c) => !removing.has(c.key));
  if (chips.length === 0) return null;

  const motionProps = (exitFast: boolean) =>
    reduce
      ? {}
      : {
          layout: 'position' as const,
          initial: { opacity: 0, scale: 0.9 },
          animate: { opacity: 1, scale: 1, transition: ENTER },
          exit: { opacity: 0, scale: 0.9, transition: exitFast ? EXIT : ENTER },
          transition: ENTER,
        };

  return (
    <LazyMotion features={domMax} strict={false}>
      <ul
        aria-label={label}
        data-testid="filter-chips"
        className={cn('flex min-h-10 flex-wrap items-center gap-2', className)}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {visible.map((c) => (
            <m.li key={c.key} {...motionProps(true)}>
              <Link
                href={c.href}
                rel="nofollow"
                aria-label={c.removeLabel}
                onClick={() => setRemoving((prev) => new Set(prev).add(c.key))}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface pl-3 pr-2.5 text-caption text-foreground transition-colors duration-fast hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {c.label}
                <X className="size-3.5" aria-hidden="true" />
              </Link>
            </m.li>
          ))}
          {visible.length > 0 && (
            <m.li key="__clear" {...motionProps(true)}>
              <Link
                href={clearAll.href}
                rel="nofollow"
                onClick={() => setRemoving(new Set(chips.map((c) => c.key)))}
                className="inline-flex h-9 items-center rounded-full px-2 text-caption text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {clearAll.label}
              </Link>
            </m.li>
          )}
        </AnimatePresence>
      </ul>
    </LazyMotion>
  );
}
