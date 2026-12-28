'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight } from 'lucide-react';

interface AisleRailProps {
  title: string;
  subtitle?: string | undefined;
  /** Small line above the title. */
  tag?: string | undefined;
  prevLabel: string;
  nextLabel: string;
  viewAll?: { href: string; label: string } | undefined;
  /** One `AisleProductTile` per child. */
  children: ReactNode;
}

/**
 * One row of colour tiles with a title and arrows (plan/54 SR-D18). The row scrolls by touch,
 * wheel and arrow keys without the buttons; tiles arrive server-rendered as children.
 */
export function AisleRail({
  title,
  subtitle,
  tag,
  prevLabel,
  nextLabel,
  viewAll,
  children,
}: AisleRailProps) {
  const row = useRef<HTMLDivElement>(null);
  const titleId = useId();

  // The arrows switch off at the first and the last tile (L12).
  const [ends, setEnds] = useState({ start: true, end: false });

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const measure = () => {
      const start = el.scrollLeft <= 1;
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
      setEnds((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      el.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, []);

  const move = (direction: 1 | -1) => {
    const el = row.current;
    // Smoothness comes from the CSS, which reduced motion switches off.
    el?.scrollBy({ left: direction * el.clientWidth * 0.8 });
  };

  return (
    <section aria-labelledby={titleId} className="aisle-row">
      <div className="aisle-row-head">
        <div className="min-w-0">
          {tag ? <p className="mb-1.5 text-sm font-semibold text-[var(--soft)]">{tag}</p> : null}
          <h2 id={titleId} className="aisle-heading aisle-h2 min-w-0 text-[var(--ink)]">
            {title}
          </h2>
          {subtitle ? <p className="mt-1.5 text-[var(--soft)]">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            className="aisle-ic max-sm:!hidden"
            aria-label={prevLabel}
            disabled={ends.start}
            onClick={() => move(-1)}
          >
            <ArrowLeft className="size-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="aisle-ic max-sm:!hidden"
            aria-label={nextLabel}
            disabled={ends.end}
            onClick={() => move(1)}
          >
            <ArrowRight className="size-5" aria-hidden="true" />
          </button>
          {viewAll ? (
            <Link href={viewAll.href} className="aisle-tx ml-2">
              {viewAll.label}
            </Link>
          ) : null}
        </div>
      </div>
      <div
        ref={row}
        className="aisle-rail aisle-rail-gap"
        tabIndex={0}
        role="group"
        aria-labelledby={titleId}
      >
        {children}
      </div>
    </section>
  );
}
