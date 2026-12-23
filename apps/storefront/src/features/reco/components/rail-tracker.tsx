'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import type { RecoRail, RecoSurface } from '@shopnetic/contracts';
import { noteRailClick } from '../rail-click';
import { track } from '../track';

/** RC-T35: a rail counts as seen when half of it is on screen for this long. */
export const RAIL_SEEN_MS = 1000;

interface RailTrackerProps {
  rail: RecoRail;
  surface: RecoSurface;
  /** The cards in order, with the slug each card links to. */
  products: ReadonlyArray<{ productId: string; slug: string }>;
  children: ReactNode;
}

/**
 * plan/52 RC-T35: sends one `rail_impression` per page view once the rail has been half visible for
 * a second, and a `rail_click` when one of its cards is opened. Tracking never changes the rail.
 */
export function RailTracker({ rail, surface, products, children }: RailTrackerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(products);
  latest.current = products;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let sent = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (sent) return;
        if (entry?.isIntersecting) {
          timer ??= setTimeout(() => {
            sent = true;
            observer.disconnect();
            const productIds = latest.current.map((p) => p.productId);
            if (productIds.length > 0) {
              track({ type: 'rail_impression', rail, surface, productIds });
            }
          }, RAIL_SEEN_MS);
        } else if (timer) {
          clearTimeout(timer);
          timer = null;
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [rail, surface]);

  const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const href = event.target.closest('a')?.getAttribute('href');
    const slug = href?.match(/\/p\/([^/?#]+)/)?.[1];
    if (!slug) return;
    const product = latest.current.find((p) => p.slug === decodeURIComponent(slug));
    if (!product) return;
    track({ type: 'rail_click', rail, surface, productId: product.productId });
    noteRailClick(product.productId, rail);
  };

  return (
    // Clicks bubble here from the card links; the links stay the keyboard targets.
    <div ref={ref} onClick={onClick} data-reco-rail={rail}>
      {children}
    </div>
  );
}
