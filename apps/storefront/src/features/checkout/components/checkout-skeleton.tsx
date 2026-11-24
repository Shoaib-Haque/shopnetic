import { useTranslations } from 'next-intl';
import { Skeleton } from '@shopnetic/ui';

export function CheckoutSkeleton() {
  const t = useTranslations('checkout');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 py-6">
      <h1 className="sr-only">{t('title')}</h1>
      <div className="lg:col-span-8 space-y-4">
        {/* Step 1 Skeleton */}
        <div className="rounded-card bg-surface p-6 space-y-4 shadow-1">
          <div className="flex items-center justify-between">
            <Skeleton variant="shimmer" className="h-6 w-48" />
            <Skeleton variant="shimmer" className="h-5 w-16" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            <Skeleton variant="shimmer" className="h-28 rounded-control" />
            <Skeleton variant="shimmer" className="h-28 rounded-control" />
          </div>
        </div>

        {/* Step 2 Skeleton */}
        <div className="rounded-card bg-surface p-6 shadow-1">
          <Skeleton variant="shimmer" className="h-6 w-40" />
        </div>

        {/* Step 3 Skeleton */}
        <div className="rounded-card bg-surface p-6 shadow-1">
          <Skeleton variant="shimmer" className="h-6 w-44" />
        </div>

        {/* Step 4 Skeleton */}
        <div className="rounded-card bg-surface p-6 shadow-1">
          <Skeleton variant="shimmer" className="h-6 w-52" />
        </div>
      </div>

      {/* Summary Skeleton */}
      <div className="lg:col-span-4">
        <div className="rounded-card bg-surface p-6 space-y-4 sticky top-20 shadow-1">
          <Skeleton variant="shimmer" className="h-6 w-36" />
          <div className="space-y-3 pt-2">
            <div className="flex justify-between">
              <Skeleton variant="shimmer" className="h-4 w-24" />
              <Skeleton variant="shimmer" className="h-4 w-16" />
            </div>
            <div className="flex justify-between">
              <Skeleton variant="shimmer" className="h-4 w-28" />
              <Skeleton variant="shimmer" className="h-4 w-12" />
            </div>
            <div className="flex justify-between">
              <Skeleton variant="shimmer" className="h-4 w-24" />
              <Skeleton variant="shimmer" className="h-4 w-14" />
            </div>
            <div className="border-t border-border pt-3 flex justify-between">
              <Skeleton variant="shimmer" className="h-5 w-24" />
              <Skeleton variant="shimmer" className="h-6 w-20" />
            </div>
          </div>
          <Skeleton variant="shimmer" className="h-11 w-full rounded-control mt-4" />
        </div>
      </div>
    </div>
  );
}
