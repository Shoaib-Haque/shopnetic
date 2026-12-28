'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AlertCircle, ChevronLeft, ChevronRight, Loader2, WifiOff } from 'lucide-react';
import { getCurrencyFactor, type SearchDocument } from '@shopnetic/contracts';
import { Button, cn } from '@shopnetic/ui';
import type { AisleColorToken } from '@/features/redesign/aisle-palette';
import { AisleProductTile } from '@/features/redesign/components/aisle-product-tile';
import { ProductCard } from '../components/product-card';
import { LISTING_GRID_CLASS } from './grid';
import { LISTING_PAGE_SIZE, MARKETPLACE_CURRENCY, listingHref, type ListingParams } from './params';

/** Bounded auto-load: pages 3 to 4 auto-load on scroll; page 5+ requires clicking "Load more". */
export const AUTO_LOAD_PAGE_CAP = 4;
/** Hard cap: maximum number of streamed pages loaded in one session (10 pages / ~240 items). */
export const HARD_CAP_PAGE = 10;

interface ListingGridStreamProps {
  initialHits: SearchDocument[];
  initialPage: number;
  totalPages: number;
  totalHits: number;
  locale: string;
  basePath: string;
  params: ListingParams;
  /** The category of a category page: it is in the path, so `params` does not have it. */
  categorySlug?: string;
  shopSlug?: string;
  brandSlug?: string;
  /** No-JS SSR fallback (the numbered <Pagination>). */
  children?: ReactNode;
  /** Shown after the first `INSET_AFTER` cards, e.g. a suggestion rail (plan/52 RC-T34). */
  inset?: ReactNode;
  /** The redesign (plan/54): colour tiles in place of cards. `mixed` = a few larger tiles. */
  aisles?: { token?: AisleColorToken | undefined; mixed?: boolean } | undefined;
}

/** The larger tiles of an unfiltered department, as in the mockup. */
const MIXED_SPANS: Readonly<Record<number, 'tall' | 'wide'>> = { 0: 'tall', 5: 'wide' };

/** plan/52 RC-T34: "under the first 12 results". */
const INSET_AFTER = 12;

interface StreamError {
  kind: 'offline' | 'server';
  message?: string;
}

function isSearchData(v: unknown): v is { data: { hits: SearchDocument[] } } {
  return (
    typeof v === 'object' &&
    v !== null &&
    'data' in v &&
    typeof v.data === 'object' &&
    v.data !== null &&
    'hits' in v.data &&
    Array.isArray(v.data.hits)
  );
}

/**
 * Hybrid progressive listing stream (plan/28 section 4, steps 2–5):
 * - Step 1: First page SSR with crawlable <Pagination> in HTML.
 * - Step 2: "Load more" button appends the next page client-side.
 * - Step 3: Auto-loads on scroll (IntersectionObserver) for pages 2–4.
 * - Step 4: Hard cap at page 10 (240 items) with link to deeper pages.
 * - Step 5: Session storage cache restores already-loaded cards on Back navigation.
 * - Updates window.history with replaceState(?page=N) as cards are loaded.
 */
export function ListingGridStream({
  initialHits,
  initialPage,
  totalPages,
  totalHits,
  locale,
  basePath,
  params,
  categorySlug,
  shopSlug,
  brandSlug,
  children,
  inset,
  aisles,
}: ListingGridStreamProps) {
  const t = useTranslations('catalog.listing');
  const [mounted, setMounted] = useState(false);
  const [hits, setHits] = useState<SearchDocument[]>(initialHits);
  const [page, setPage] = useState(initialPage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<StreamError | null>(null);

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  loadingRef.current = loading;

  const storageKey = `listing-stream:${basePath}:${listingHref(basePath, params, { page: 1 })}`;

  // Restore cached items on Back navigation
  useEffect(() => {
    setMounted(true);
    try {
      const cached = sessionStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached) as { hits?: SearchDocument[]; page?: number };
        if (
          Array.isArray(parsed.hits) &&
          parsed.hits.length >= initialHits.length &&
          typeof parsed.page === 'number' &&
          parsed.page > initialPage
        ) {
          setHits(parsed.hits);
          setPage(parsed.page);
        }
      }
    } catch {
      // sessionStorage might be restricted or corrupted — ignore
    }
  }, [basePath, initialHits.length, initialPage, storageKey]);

  // Save to sessionStorage when hits or page updates
  useEffect(() => {
    if (!mounted || page <= initialPage) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ hits, page }));
    } catch {
      // ignore storage quota errors
    }
  }, [hits, mounted, page, initialPage, storageKey]);

  const loadNextPage = useCallback(async () => {
    if (loadingRef.current || page >= totalPages || page - initialPage + 1 >= HARD_CAP_PAGE) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setError({ kind: 'offline' });
      return;
    }

    setLoading(true);
    setError(null);

    const nextPage = page + 1;
    const factor = getCurrencyFactor(MARKETPLACE_CURRENCY);
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    const category = categorySlug ?? params.categoryPath;
    if (category) sp.set('categoryPath', category);
    if (shopSlug) sp.set('sellerSlug', shopSlug);
    if (brandSlug) {
      sp.append('brandSlugs', brandSlug);
    } else {
      for (const b of params.brands) sp.append('brandSlugs', b);
    }
    if (params.minPrice !== undefined) {
      sp.set('minPrice', String(Math.round(params.minPrice * factor)));
    }
    if (params.maxPrice !== undefined) {
      sp.set('maxPrice', String(Math.round(params.maxPrice * factor)));
    }
    if (params.minRating !== undefined) sp.set('minRating', String(params.minRating));
    if (params.inStockOnly) sp.set('inStockOnly', 'true');
    if (params.digitalOnly) sp.set('digitalOnly', 'true');
    if (params.sortBy) sp.set('sortBy', params.sortBy);
    sp.set('page', String(nextPage));
    sp.set('limit', String(LISTING_PAGE_SIZE));

    try {
      const res = await fetch(`/api/search?${sp.toString()}`, {
        headers: { Accept: 'application/json' },
      });

      if (!res.ok) {
        setError({ kind: 'server' });
        setLoading(false);
        return;
      }

      const json: unknown = await res.json();
      const newHits = isSearchData(json) ? json.data.hits : [];

      if (newHits.length > 0) {
        setHits((prev) => {
          const existingIds = new Set(prev.map((h) => h.id));
          const uniqueNew = newHits.filter((h) => !existingIds.has(h.id));
          return [...prev, ...uniqueNew];
        });
        setPage(nextPage);

        // Update URL shallowly without causing full Next.js page re-render
        if (typeof window !== 'undefined') {
          const nextHref = listingHref(basePath, params, { page: nextPage });
          window.history.replaceState(null, '', nextHref);
        }
      }
    } catch {
      const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
      setError({ kind: isOffline ? 'offline' : 'server' });
    } finally {
      setLoading(false);
    }
  }, [basePath, brandSlug, categorySlug, initialPage, page, params, shopSlug, totalPages]);

  // IntersectionObserver for auto-load between page 2 and AUTO_LOAD_PAGE_CAP
  useEffect(() => {
    if (!mounted) return;
    if (page < 2 || page >= AUTO_LOAD_PAGE_CAP || page >= totalPages) return;
    if (page - initialPage + 1 >= HARD_CAP_PAGE) return;
    if (loading || error) return;

    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          loadNextPage();
        }
      },
      { rootMargin: '300px' },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [error, initialPage, loadNextPage, loading, mounted, page, totalPages]);

  const isHardCapped = page - initialPage + 1 >= HARD_CAP_PAGE;

  const gridClass = aisles ? 'aisle-quilt aisle-quilt-gap' : LISTING_GRID_CLASS;

  const card = (product: SearchDocument, i: number) =>
    aisles ? (
      <li key={product.id} className={cn(aisles.mixed && MIXED_SPANS[i])}>
        <AisleProductTile
          product={product}
          locale={locale}
          priority={i < 4}
          aisle={aisles.token}
          morph
          span={aisles.mixed ? MIXED_SPANS[i] : undefined}
          {...(shopSlug ? { shopSlug } : {})}
        />
      </li>
    ) : (
      <li key={product.id}>
        <ProductCard
          product={product}
          locale={locale}
          priority={i < 4}
          morph
          {...(shopSlug ? { shopSlug } : {})}
        />
      </li>
    );

  return (
    <div className="flex flex-col gap-6">
      {/* Deep-link banner: when arriving on page 2+, provide navigation back to page 1 */}
      {initialPage > 1 && (
        <div className="flex items-center justify-between rounded-card bg-surface px-4 py-2.5 text-body-sm shadow-1">
          <Link
            href={listingHref(basePath, params, { page: 1 })}
            className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span>{t('backToFirst')}</span>
          </Link>
        </div>
      )}

      <h2 className="sr-only">{t('resultsLabel')}</h2>
      {inset ? (
        <>
          <ul className={gridClass}>{hits.slice(0, INSET_AFTER).map(card)}</ul>
          {inset}
          {hits.length > INSET_AFTER && (
            <ul className={gridClass}>
              {hits.slice(INSET_AFTER).map((p, i) => card(p, i + INSET_AFTER))}
            </ul>
          )}
        </>
      ) : (
        <ul className={gridClass}>{hits.map(card)}</ul>
      )}

      {/* After hydration: progressive stream controls */}
      {mounted && (
        <div className="flex flex-col items-center gap-4 pt-2">
          {/* Inline Loading Indicator */}
          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2 text-sm text-muted-foreground"
            >
              <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
              <span>{t('loadingMore')}</span>
            </div>
          )}

          {/* Inline Error State with Retry Button */}
          {error && (
            <div
              role="alert"
              className="flex w-full max-w-md flex-col items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-4 text-center text-sm"
            >
              <div className="flex items-center gap-1.5 font-medium text-destructive">
                {error.kind === 'offline' ? (
                  <WifiOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{error.kind === 'offline' ? t('loadMoreOffline') : t('loadMoreError')}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={loadNextPage}
                className="mt-1"
              >
                {t('retry')}
              </Button>
            </div>
          )}

          {/* Hard Stop UI when reaching HARD_CAP_PAGE relative cap */}
          {isHardCapped && page < totalPages && (
            <div className="flex flex-col items-center gap-2 rounded-card bg-surface p-5 text-center text-body-sm shadow-1">
              <p className="text-muted-foreground">
                {t('hardCapNotice', {
                  count: hits.length,
                  total: totalHits.toLocaleString(),
                  nextPage: page + 1,
                })}
              </p>
              <Link
                href={listingHref(basePath, params, { page: page + 1 })}
                className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
              >
                <span>{t('goToPage', { page: page + 1 })}</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          )}

          {/* Manual "Load More" Button:
              - On Page 1 (before auto-load)
              - On Page 5+ up to relative hard cap */}
          {!loading &&
            !error &&
            !isHardCapped &&
            page < totalPages &&
            (page === 1 || page >= AUTO_LOAD_PAGE_CAP) && (
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={loadNextPage}
                className="min-w-44 font-medium"
              >
                {t('loadMore')}
              </Button>
            )}

          {/* Auto-Load Sentinel (Pages 2 to AUTO_LOAD_PAGE_CAP - 1) */}
          {!loading &&
            !error &&
            !isHardCapped &&
            page >= 2 &&
            page < AUTO_LOAD_PAGE_CAP &&
            page < totalPages && (
              <div ref={sentinelRef} className="h-10 w-full" aria-hidden="true" />
            )}

          {/* No-JS fallback preserved in noscript */}
          <noscript className="w-full">{children}</noscript>
        </div>
      )}

      {/* Numbered <Pagination>: rendered in SSR (for SEO & no-JS) and kept on deep links while on initialPage, hidden once streamed further */}
      {(!mounted || (initialPage > 1 && page === initialPage)) && (
        <div className="w-full pt-2">{children}</div>
      )}
    </div>
  );
}
