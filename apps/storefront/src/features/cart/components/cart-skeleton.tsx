import { Skeleton, cn } from '@shopnetic/ui';

/** One seller group, box for box with `SellerCartGroup` + `CartLineItem` (plan/40 section 4.4). */
function GroupSkeleton({ titleWidth }: { titleWidth: string }) {
  return (
    <div className="rounded-card bg-surface p-4 shadow-1 md:p-6">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <Skeleton variant="shimmer" className={`h-6 ${titleWidth}`} />
        <Skeleton variant="shimmer" className="h-5 w-28" />
      </div>
      <div className="flex gap-3 py-4 sm:gap-4">
        <Skeleton variant="shimmer" className="size-[4.5rem] shrink-0 rounded-control sm:size-24" />
        <div className="flex flex-1 flex-col gap-2">
          <div className="flex justify-between gap-3">
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton variant="shimmer" className="h-4 w-3/4" />
              <Skeleton variant="shimmer" className="h-4 w-1/3" />
            </div>
            <Skeleton variant="shimmer" className="h-7 w-20" />
          </div>
          <div className="flex items-center justify-between">
            <Skeleton variant="shimmer" className="h-11 w-32 rounded-control" />
            <Skeleton variant="shimmer" className="h-5 w-40" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function CartSkeleton({ gutter }: { gutter: string }) {
  return (
    <div className={cn(gutter, 'py-6')} aria-busy="true">
      <Skeleton variant="shimmer" className="mb-6 h-9 w-56" />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
        <div className="space-y-6 lg:col-span-8">
          <GroupSkeleton titleWidth="w-40" />
          <GroupSkeleton titleWidth="w-48" />
        </div>
        <div className="lg:col-span-4">
          <div className="space-y-4 rounded-card bg-surface p-4 shadow-1 md:p-6">
            <Skeleton variant="shimmer" className="h-7 w-40" />
            <div className="space-y-3 pt-1">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex justify-between">
                  <Skeleton variant="shimmer" className="h-5 w-28" />
                  <Skeleton variant="shimmer" className="h-5 w-24" />
                </div>
              ))}
              <div className="flex justify-between border-t border-border pt-3">
                <Skeleton variant="shimmer" className="h-6 w-32" />
                <Skeleton variant="shimmer" className="h-7 w-24" />
              </div>
            </div>
            <Skeleton variant="shimmer" className="mt-2 h-12 w-full rounded-control" />
          </div>
        </div>
      </div>
    </div>
  );
}
