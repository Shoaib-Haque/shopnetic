'use client';

import { Button } from './button';

export interface LoadMoreButtonProps {
  pages: { hasMore: boolean; loading: boolean; more: () => Promise<void> };
  label: string;
}

/** The button under a list that has another page (see `useLoadMore`). */
export function LoadMoreButton({ pages, label }: LoadMoreButtonProps) {
  if (!pages.hasMore) return null;
  return (
    <div className="flex justify-center">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        loading={pages.loading}
        onClick={() => void pages.more()}
      >
        {label}
      </Button>
    </div>
  );
}
