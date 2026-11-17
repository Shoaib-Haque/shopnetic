import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@shopnetic/ui';

interface PaginationProps {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
}

/** 1 … 4 5 [6] 7 8 … 20 — always first/last, two either side of the current page. */
export function pageWindow(page: number, totalPages: number): (number | 'gap')[] {
  const pages = new Set<number>([1, totalPages]);
  for (let p = page - 2; p <= page + 2; p++) if (p >= 1 && p <= totalPages) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | 'gap')[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) out.push('gap');
    out.push(p);
  });
  return out;
}

/**
 * Numbered pagination as real `<a href>` links (plan/28 section 4, plan/10
 * section 1 — crawlable, never JS-only). Every link keeps the current filters.
 */
export async function Pagination({ page, totalPages, hrefFor }: PaginationProps) {
  if (totalPages <= 1) return null;
  const t = await getTranslations('catalog.pagination');
  const item =
    'flex h-9 min-w-9 items-center justify-center rounded-md border px-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

  return (
    <nav aria-label={t('label')} className="flex justify-center pt-2">
      <ul className="flex flex-wrap items-center gap-1.5">
        <li>
          {page > 1 ? (
            <Link
              href={hrefFor(page - 1)}
              rel="prev"
              className={cn(item, 'gap-1 bg-background hover:bg-muted')}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {t('previous')}
            </Link>
          ) : (
            <span
              className={cn(item, 'gap-1 text-muted-foreground opacity-60')}
              aria-disabled="true"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              {t('previous')}
            </span>
          )}
        </li>
        {pageWindow(page, totalPages).map((p, i) =>
          p === 'gap' ? (
            <li key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted-foreground">
              …
            </li>
          ) : (
            <li key={p}>
              {p === page ? (
                <span
                  aria-current="page"
                  className={cn(
                    item,
                    'border-primary bg-primary font-semibold text-primary-foreground',
                  )}
                >
                  {p}
                </span>
              ) : (
                <Link
                  href={hrefFor(p)}
                  aria-label={t('page', { page: p })}
                  className={cn(item, 'bg-background hover:bg-muted')}
                >
                  {p}
                </Link>
              )}
            </li>
          ),
        )}
        <li>
          {page < totalPages ? (
            <Link
              href={hrefFor(page + 1)}
              rel="next"
              className={cn(item, 'gap-1 bg-background hover:bg-muted')}
            >
              {t('next')}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          ) : (
            <span
              className={cn(item, 'gap-1 text-muted-foreground opacity-60')}
              aria-disabled="true"
            >
              {t('next')}
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          )}
        </li>
      </ul>
    </nav>
  );
}
