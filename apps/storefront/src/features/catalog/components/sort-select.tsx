'use client';

import { useTransition } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

export function SortSelect() {
  const t = useTranslations('catalog.sort');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const currentSort = searchParams.get('sortBy') || 'relevance';

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    const params = new URLSearchParams(searchParams.toString());
    params.set('page', '1');
    if (val === 'relevance') {
      params.delete('sortBy');
    } else {
      params.set('sortBy', val);
    }
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  };

  return (
    <div className="flex items-center gap-2 text-xs">
      <label htmlFor="sort-select" className="text-muted-foreground whitespace-nowrap">
        {t('label')}
      </label>
      <select
        id="sort-select"
        value={currentSort}
        onChange={handleChange}
        disabled={isPending}
        className="h-8 rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary cursor-pointer"
      >
        <option value="relevance">{t('relevance')}</option>
        <option value="price_asc">{t('priceAsc')}</option>
        <option value="price_desc">{t('priceDesc')}</option>
        <option value="newest">{t('newest')}</option>
        <option value="best_selling">{t('bestSelling')}</option>
      </select>
    </div>
  );
}
