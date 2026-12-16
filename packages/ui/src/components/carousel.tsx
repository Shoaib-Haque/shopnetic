'use client';

import { Children, useCallback, useEffect, useState, type ReactNode } from 'react';
import useEmblaCarousel from 'embla-carousel-react';

/** Re-exported so apps build custom embla layouts (PDP gallery) without importing embla directly (D1). */
export { useEmblaCarousel };
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../lib/cn';

export interface CarouselProps {
  /** Slides — usually server-rendered cards passed straight through (plan/CODING-RULES.md section C2). */
  children: ReactNode;
  /** Already-localized accessible name of the carousel region. */
  ariaLabel: string;
  /** Already-localized labels for the arrow buttons. */
  prevLabel: string;
  nextLabel: string;
  /** Width of each slide, e.g. `basis-1/2 sm:basis-1/3 lg:basis-1/5`. */
  slideClassName?: string;
  /**
   * One label per slide, for a full-width carousel (one slide per view): adds a dot per slide and
   * the left / right arrow keys, and drops every control when there is only one slide. Without it
   * the carousel is a plain rail.
   */
  dotLabels?: readonly string[];
  className?: string;
}

/**
 * Horizontal carousel wrapper over embla (plan/01 — storefront carousel decision,
 * plan/CODING-RULES.md section D1). Native swipe/drag on touch, arrow buttons on
 * pointer devices; arrows fade out at either end instead of snapping away
 * (section G11). Slides stay in the server HTML, so rail content remains
 * crawlable — only the scrolling behaviour is client-side.
 */
export function Carousel({
  children,
  ariaLabel,
  prevLabel,
  nextLabel,
  slideClassName = 'basis-1/2 sm:basis-1/3 md:basis-1/4 lg:basis-1/5',
  dotLabels,
  className,
}: CarouselProps) {
  const [viewportRef, api] = useEmblaCarousel({
    align: 'start',
    slidesToScroll: 'auto',
    containScroll: 'trimSnaps',
  });
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);
  const [selected, setSelected] = useState(0);
  const dots = dotLabels && dotLabels.length > 1 ? dotLabels : undefined;
  const hasArrows = !dotLabels || dots !== undefined;

  const sync = useCallback(() => {
    if (!api) return;
    setCanPrev(api.canScrollPrev());
    setCanNext(api.canScrollNext());
    setSelected(api.selectedScrollSnap());
  }, [api]);

  useEffect(() => {
    if (!api) return;
    sync();
    api.on('select', sync);
    api.on('reInit', sync);
    return () => {
      api.off('select', sync);
      api.off('reInit', sync);
    };
  }, [api, sync]);

  const arrow =
    'absolute top-1/2 z-10 hidden h-16 w-9 -translate-y-1/2 items-center justify-center rounded-md border bg-background/95 text-foreground shadow-md transition-opacity duration-200 hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring sm:flex';

  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label={ariaLabel}
      onKeyDown={
        dots
          ? (e) => {
              if (e.key === 'ArrowLeft') api?.scrollPrev();
              else if (e.key === 'ArrowRight') api?.scrollNext();
            }
          : undefined
      }
      className={cn('relative', className)}
    >
      <div ref={viewportRef} className="overflow-hidden">
        <div className="-ml-3 flex touch-pan-y">
          {Children.toArray(children).map((child, i) => (
            <div
              key={i}
              role="group"
              aria-roledescription="slide"
              className={cn('min-w-0 shrink-0 grow-0 pl-3', slideClassName)}
            >
              {child}
            </div>
          ))}
        </div>
      </div>
      {hasArrows && (
        <>
          <button
            type="button"
            aria-label={prevLabel}
            onClick={() => api?.scrollPrev()}
            disabled={!canPrev}
            className={cn(
              arrow,
              'left-0',
              canPrev ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label={nextLabel}
            onClick={() => api?.scrollNext()}
            disabled={!canNext}
            className={cn(
              arrow,
              'right-0',
              canNext ? 'opacity-100' : 'pointer-events-none opacity-0',
            )}
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </>
      )}
      {dots && (
        <div className="mt-2 flex items-center justify-center">
          {dots.map((label, i) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              aria-current={selected === i ? 'true' : undefined}
              onClick={() => api?.scrollTo(i)}
              className="group/dot grid size-6 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span
                className={cn(
                  'size-2.5 rounded-full transition-colors',
                  selected === i
                    ? 'bg-primary'
                    : 'bg-muted-foreground/40 group-hover/dot:bg-muted-foreground',
                )}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
