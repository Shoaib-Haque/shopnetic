import { Skeleton } from '@shopnetic/ui';

export function CartSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <Skeleton className="h-8 w-48 mb-8" />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Main Cart Items Skeleton */}
        <div className="lg:col-span-8 space-y-6">
          {/* Seller Group 1 */}
          <div className="rounded-lg border border-border bg-card p-5 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-border">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="flex gap-4 py-2">
              <Skeleton className="h-20 w-20 rounded-md shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-3 w-1/4" />
                <div className="flex justify-between items-center pt-2">
                  <Skeleton className="h-8 w-24 rounded-md" />
                  <Skeleton className="h-5 w-16" />
                </div>
              </div>
            </div>
          </div>

          {/* Seller Group 2 */}
          <div className="rounded-lg border border-border bg-card p-5 space-y-4">
            <div className="flex justify-between items-center pb-3 border-b border-border">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="flex gap-4 py-2">
              <Skeleton className="h-20 w-20 rounded-md shrink-0" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
                <div className="flex justify-between items-center pt-2">
                  <Skeleton className="h-8 w-24 rounded-md" />
                  <Skeleton className="h-5 w-16" />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Sidebar Skeleton */}
        <div className="lg:col-span-4">
          <div className="rounded-lg border border-border bg-card p-5 space-y-4">
            <Skeleton className="h-5 w-32 pb-2" />
            <div className="space-y-3 pt-2">
              <div className="flex justify-between">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-16" />
              </div>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-24" />
              </div>
              <div className="flex justify-between">
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-24" />
              </div>
              <div className="flex justify-between pt-3 border-t border-border">
                <Skeleton className="h-6 w-24" />
                <Skeleton className="h-6 w-20" />
              </div>
            </div>
            <Skeleton className="h-11 w-full rounded-full mt-4" />
          </div>
        </div>
      </div>
    </div>
  );
}
