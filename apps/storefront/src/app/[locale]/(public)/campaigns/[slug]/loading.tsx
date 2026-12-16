import { Skeleton } from '@shopnetic/ui';
import { ListingSkeleton } from '@/features/catalog/listing/listing-skeleton';

export default function CampaignLoading() {
  return (
    <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-6 px-4 py-6 sm:px-6">
      <div className="overflow-hidden rounded-card bg-surface shadow-1">
        <Skeleton variant="shimmer" className="aspect-[3/2] w-full md:aspect-[16/5]" />
        <div className="space-y-2 p-5 sm:p-6">
          <Skeleton variant="shimmer" className="h-8 w-64" />
          <Skeleton variant="shimmer" className="h-4 w-96 max-w-full" />
        </div>
      </div>
      <ListingSkeleton />
    </div>
  );
}
