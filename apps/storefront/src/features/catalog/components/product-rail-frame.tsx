import type { ReactNode } from 'react';
import Link from 'next/link';
import { Carousel, SectionHeader } from '@shopnetic/ui';

interface ProductRailFrameProps {
  /**
   * `card` (default): its own white card (PDP and other pages).
   * `band`: no card, a SectionHeader; the home page puts it in a full-width tonal band (plan/40 section 5.2).
   */
  variant?: 'card' | 'band';
  title: string;
  subtitle?: string;
  viewAll?: { href: string; label: string };
  prevLabel: string;
  nextLabel: string;
  /** One card per slide (`ProductCard`, or a card with an action under it). */
  children: ReactNode;
}

/**
 * The card-style rail box (own white card, title row, carousel). Not async and takes its labels as
 * props, so the server `ProductRail` and the browser-rendered suggestion rails (plan/52 RC3) share it.
 */
export function ProductRailFrame({
  variant = 'card',
  title,
  subtitle,
  viewAll,
  prevLabel,
  nextLabel,
  children,
}: ProductRailFrameProps) {
  if (variant === 'band') {
    return (
      <div>
        <SectionHeader
          title={title}
          {...(subtitle ? { subtitle } : {})}
          {...(viewAll ? { action: viewAll } : {})}
        />
        <Carousel
          ariaLabel={title}
          prevLabel={prevLabel}
          nextLabel={nextLabel}
          slideClassName="basis-[46%] sm:basis-1/3 lg:basis-1/4"
        >
          {children}
        </Carousel>
      </div>
    );
  }

  return (
    <section className="rounded-md bg-background p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-lg font-bold tracking-tight sm:text-xl">{title}</h2>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {viewAll && (
          <Link
            href={viewAll.href}
            className="shrink-0 text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {viewAll.label}
          </Link>
        )}
      </div>

      <Carousel
        ariaLabel={title}
        prevLabel={prevLabel}
        nextLabel={nextLabel}
        slideClassName="basis-[46%] sm:basis-1/3 md:basis-1/4 lg:basis-1/5 xl:basis-1/6"
      >
        {children}
      </Carousel>
    </section>
  );
}
