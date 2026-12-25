import { Skeleton } from '@shopnetic/ui';
import {
  AisleTileSkeleton,
  ProductCardSkeleton,
} from '@/features/catalog/listing/listing-skeleton';

/**
 * plan/52 RC-T31: stands in for a suggestion rail while it streams. Same box as `ProductRailFrame`
 * (title row + one row of cards), so the page does not jump when the rail arrives.
 */
export function RailSkeleton({ label, aisles = false }: { label: string; aisles?: boolean }) {
  if (aisles) {
    return (
      <section aria-busy="true" aria-label={label} className="aisle-row">
        <div className="aisle-row-head">
          <Skeleton variant="shimmer" className="h-9 w-64" />
        </div>
        <div className="aisle-rail aisle-rail-gap !overflow-hidden">
          {[0, 1, 2, 3, 4].map((i) => (
            <AisleTileSkeleton key={i} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <section
      aria-busy="true"
      aria-label={label}
      className="rounded-md bg-background p-4 shadow-sm sm:p-5"
    >
      <Skeleton variant="shimmer" className="mb-3 h-7 w-56" />
      <div className="-ml-3 flex overflow-hidden">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="min-w-0 shrink-0 pl-3 basis-[46%] sm:basis-1/3 md:basis-1/4 lg:basis-1/5 xl:basis-1/6"
          >
            <ProductCardSkeleton />
          </div>
        ))}
      </div>
    </section>
  );
}
