import { Skeleton } from '@shopnetic/ui';

/**
 * Same shape as `ListingResults` (sidebar + toolbar + grid) so a filter or
 * sort change swaps in a skeleton without layout shift (plan/CODING-RULES.md
 * section E4 — a dataset change is a new first load, not frozen old rows).
 */
export function ListingSkeleton() {
  return (
    <div className="flex gap-6" aria-busy="true">
      <div className="hidden w-60 shrink-0 flex-col gap-6 lg:flex">
        {[5, 2, 6, 3].map((rows, i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="h-4 w-24" />
            {Array.from({ length: rows }, (_, j) => (
              <Skeleton key={j} className="h-3.5 w-40" />
            ))}
          </div>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-9 w-56" />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-md p-3 ring-1 ring-border/70">
              <Skeleton className="aspect-square w-full" />
              <Skeleton className="h-3 w-1/3" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-5 w-1/2" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
