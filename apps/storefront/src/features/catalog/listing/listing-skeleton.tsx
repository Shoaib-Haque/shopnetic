import { Skeleton, cn } from '@shopnetic/ui';
import { LISTING_GRID_CLASS } from './grid';

/**
 * One product card, box for box (plan/40 section 4.4): `Surface` p-3 →
 * square image well → brand caption → 2-line title → price → seller line.
 */
export function ProductCardSkeleton() {
  return (
    <div className="flex h-full flex-col rounded-card bg-surface p-3 shadow-1">
      <Skeleton
        variant="shimmer"
        className="mb-3 aspect-square w-full rounded-[calc(var(--radius-card)-4px)]"
      />
      <div className="flex flex-1 flex-col gap-1">
        <Skeleton variant="shimmer" className="h-4 w-1/3" />
        <div className="flex flex-col gap-1">
          <Skeleton variant="shimmer" className="h-4 w-full" />
          <Skeleton variant="shimmer" className="h-4 w-2/3" />
        </div>
        <div className="mt-auto pt-2">
          <Skeleton variant="shimmer" className="h-6 w-1/2" />
          <Skeleton variant="shimmer" className="mt-1 h-4 w-3/4" />
        </div>
      </div>
    </div>
  );
}

/**
 * Same shape as `ListingResults` (facet column + toolbar + grid) so a filter
 * or sort change swaps in a skeleton without layout shift (plan/CODING-RULES.md
 * section E4 — a dataset change is a new first load, not frozen old rows).
 */
export function ListingSkeleton({ aisles = false }: { aisles?: boolean }) {
  return (
    <div className="flex gap-6" aria-busy="true">
      <div
        className={cn(
          'hidden w-[16.5rem] shrink-0 flex-col gap-6 self-start lg:flex',
          !aisles && 'rounded-card bg-surface p-4 shadow-1',
        )}
      >
        {[5, 2, 6, 3].map((rows, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton variant="shimmer" className="h-5 w-24" />
            {Array.from({ length: rows }, (_, j) => (
              <Skeleton key={j} variant="shimmer" className="h-6 w-40" />
            ))}
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex min-h-11 items-center justify-between gap-3">
          <Skeleton variant="shimmer" className="h-5 w-40" />
          <div className="flex gap-2">
            <Skeleton variant="shimmer" className="h-11 w-28 rounded-control lg:hidden" />
            <Skeleton variant="shimmer" className="h-11 w-40 rounded-control sm:w-64" />
          </div>
        </div>
        {aisles ? (
          <ul className="aisle-quilt aisle-quilt-gap">
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i}>
                <AisleTileSkeleton />
              </li>
            ))}
          </ul>
        ) : (
          <ul className={LISTING_GRID_CLASS}>
            {Array.from({ length: 12 }, (_, i) => (
              <li key={i}>
                <ProductCardSkeleton />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Stands in for one colour tile of the redesign (plan/54). */
export function AisleTileSkeleton() {
  return (
    <Skeleton
      variant="shimmer"
      className="h-full min-h-[310px] w-full rounded-[var(--aisle-rad)]"
    />
  );
}
