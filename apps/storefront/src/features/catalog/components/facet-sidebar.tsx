'use client';

import { useState, useTransition } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Filter } from 'lucide-react';
import type { SearchBrandFacet, SearchCategoryFacet } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';

interface FacetSidebarProps {
  brands: SearchBrandFacet[];
  categories: SearchCategoryFacet[];
  priceStats?: { min: number; max: number } | undefined;
  locale: string;
}

export function FacetSidebar({
  brands,
  categories: _categories,
  locale: _locale,
}: FacetSidebarProps) {
  const t = useTranslations('catalog.filter');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [, startTransition] = useTransition();

  const currentMinPrice = searchParams.get('minPrice') || '';
  const currentMaxPrice = searchParams.get('maxPrice') || '';
  const currentInStock = searchParams.get('inStockOnly') === 'true';
  const currentBrandIds = searchParams.getAll('brandIds[]');

  const [minPrice, setMinPrice] = useState(currentMinPrice);
  const [maxPrice, setMaxPrice] = useState(currentMaxPrice);

  const updateParam = (key: string, value: string | null) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('page', '1'); // Reset to page 1 on filter change
    if (value === null || value === '') {
      params.delete(key);
    } else {
      params.set(key, value);
    }
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  };

  const handlePriceApply = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams(searchParams.toString());
    params.set('page', '1');
    if (minPrice)
      params.set('minPrice', String(Number(minPrice) * 100)); // convert dollars to minor
    else params.delete('minPrice');

    if (maxPrice) params.set('maxPrice', String(Number(maxPrice) * 100));
    else params.delete('maxPrice');

    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  };

  const toggleBrand = (brandId: string) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('page', '1');
    const existing = params.getAll('brandIds[]');
    params.delete('brandIds[]');

    if (existing.includes(brandId)) {
      existing.filter((id) => id !== brandId).forEach((id) => params.append('brandIds[]', id));
    } else {
      [...existing, brandId].forEach((id) => params.append('brandIds[]', id));
    }

    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  };

  const handleInStockChange = (checked: boolean) => {
    updateParam('inStockOnly', checked ? 'true' : null);
  };

  const clearAllFilters = () => {
    const params = new URLSearchParams();
    const q = searchParams.get('q');
    if (q) params.set('q', q);
    const sortBy = searchParams.get('sortBy');
    if (sortBy) params.set('sortBy', sortBy);

    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`);
    });
  };

  const hasActiveFilters =
    Boolean(currentMinPrice) ||
    Boolean(currentMaxPrice) ||
    currentInStock ||
    currentBrandIds.length > 0;

  return (
    <aside className="w-full space-y-6 text-sm">
      <div className="flex items-center justify-between pb-3 border-b">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Filter className="h-4 w-4" />
          <span>{t('title')}</span>
        </div>
        {hasActiveFilters && (
          <button
            type="button"
            onClick={clearAllFilters}
            className="text-xs text-primary hover:underline font-medium"
          >
            Clear all
          </button>
        )}
      </div>

      {/* In Stock Filter */}
      <div className="space-y-2">
        <label className="flex items-center justify-between cursor-pointer">
          <span className="font-medium text-foreground">{t('inStock')}</span>
          <input
            type="checkbox"
            checked={currentInStock}
            onChange={(e) => handleInStockChange(e.target.checked)}
            className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
        </label>
      </div>

      {/* Price Range Filter */}
      <div className="space-y-3 pt-3 border-t">
        <span className="font-medium text-foreground block">{t('priceRange')}</span>
        <form onSubmit={handlePriceApply} className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-muted-foreground block mb-1">
                {t('minPrice')} ($)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={minPrice}
                onChange={(e) => setMinPrice(e.target.value)}
                placeholder="0"
                className="w-full h-8 px-2.5 text-xs rounded-md border border-input bg-background"
              />
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground block mb-1">
                {t('maxPrice')} ($)
              </label>
              <input
                type="number"
                min="0"
                step="1"
                value={maxPrice}
                onChange={(e) => setMaxPrice(e.target.value)}
                placeholder="Max"
                className="w-full h-8 px-2.5 text-xs rounded-md border border-input bg-background"
              />
            </div>
          </div>
          <Button type="submit" size="sm" variant="outline" className="w-full h-8 text-xs">
            {t('apply')}
          </Button>
        </form>
      </div>

      {/* Brand Filter */}
      {brands.length > 0 && (
        <div className="space-y-3 pt-3 border-t">
          <span className="font-medium text-foreground block">{t('brands')}</span>
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {brands.map((b) => {
              const checked = currentBrandIds.includes(b.id);
              return (
                <label
                  key={b.id}
                  className="flex items-center justify-between cursor-pointer py-0.5 hover:text-foreground text-muted-foreground text-xs"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleBrand(b.id)}
                      className="h-3.5 w-3.5 rounded border-gray-300 text-primary focus:ring-primary"
                    />
                    <span>{b.name}</span>
                  </div>
                  <span className="text-[10px] text-muted-foreground font-mono">({b.count})</span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
}
