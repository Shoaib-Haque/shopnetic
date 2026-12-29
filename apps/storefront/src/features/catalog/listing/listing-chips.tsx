import { getTranslations } from 'next-intl/server';
import { fetchBrandDirectory, type CategoryItem } from '../api';
import { localized } from '@/lib/localized';
import { FilterChipsRow } from './filter-chips-row';
import { buildFilterChips, clearAllHref, type ChipScope } from './filter-chips';
import { MARKETPLACE_CURRENCY, type ListingParams } from './params';

interface ListingChipsProps {
  locale: string;
  basePath: string;
  params: ListingParams;
  scope: ChipScope;
  categories: CategoryItem[];
}

/** Lines the chips up with the grid column on lg+ (facet column 16.5rem + gap-6). */
const ALIGN_WITH_GRID = 'lg:pl-[18rem]';

/** Brand slug → display name; only fetched when a brand filter is on (cached 300s). */
async function brandNames(locale: string, wanted: string[]): Promise<Map<string, string>> {
  if (wanted.length === 0) return new Map();
  try {
    const brands = await fetchBrandDirectory();
    return new Map(brands.map((b) => [b.slug, localized(b.displayNameI18n, locale, b.name)]));
  } catch {
    return new Map(); // directory down → the chip shows the slug, the filter still works
  }
}

/**
 * Server half of the chips row. Lives in the page, **outside** the keyed
 * listing Suspense, so the client row persists across filter changes and can
 * animate the reflow (plan/40 section 6.5) instead of remounting.
 */
export async function ListingChips({
  locale,
  basePath,
  params,
  scope,
  categories,
}: ListingChipsProps) {
  const t = await getTranslations('catalog.filter');
  const names = await brandNames(locale, scope.brandFixed ? [] : params.brands);

  // Whole amounts read "$15", not "$15.00", in a chip.
  const money = (major: number) =>
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: MARKETPLACE_CURRENCY,
      ...(Number.isInteger(major) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(major);

  const chips = buildFilterChips(basePath, params, scope, {
    categoryName: (slug) => {
      const c = categories.find((x) => x.slug === slug);
      return c ? localized(c.nameI18n, locale, slug) : slug;
    },
    brandName: (slug) => names.get(slug) ?? slug,
    price: (min, max) =>
      min && max !== undefined
        ? t('priceBetween', { min: money(min), max: money(max) })
        : max !== undefined
          ? t('priceUnder', { max: money(max) })
          : t('priceOver', { min: money(min ?? 0) }),
    rating: (min) => t('ratingAndUp', { count: min }),
    inStock: t('inStock'),
    digital: t('digitalOnly'),
    onSale: t('onSale'),
  });

  return (
    <FilterChipsRow
      className={ALIGN_WITH_GRID}
      label={t('active')}
      chips={chips.map((c) => ({ ...c, removeLabel: t('remove', { label: c.label }) }))}
      clearAll={{ href: clearAllHref(basePath, params), label: t('clearAll') }}
    />
  );
}
