'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { SearchSortBy } from '@shopnetic/contracts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@shopnetic/ui';

interface SortSelectProps {
  value: SearchSortBy;
  label: string;
  /** Localized option labels and the target URL for each, computed on the server. */
  options: { value: SearchSortBy; label: string; href: string }[];
}

/** Sort control — the only listing control that needs JS (a select can't be a link). */
export function SortSelect({ value, label, options }: SortSelectProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2 text-body-sm">
      {/* Phones: label for screen readers only, so Filters + Sort fit at 360px. */}
      <span
        id="listing-sort-label"
        className="sr-only whitespace-nowrap text-muted-foreground sm:not-sr-only"
      >
        {label}
      </span>
      <Select
        value={value}
        disabled={pending}
        onValueChange={(v) => {
          const target = options.find((o) => o.value === v);
          if (target) startTransition(() => router.push(target.href));
        }}
      >
        <SelectTrigger
          aria-labelledby="listing-sort-label"
          className="h-11 w-40 sm:w-48"
          aria-busy={pending}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
