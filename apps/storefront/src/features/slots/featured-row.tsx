import { useTranslations } from 'next-intl';
import type { PublicFeaturedSlotResponse } from '@shopnetic/contracts';
import { StatusBadge, Surface } from '@shopnetic/ui';
import { ProductCard } from '@/features/catalog/components/product-card';
import { localized } from '@/lib/localized';

interface FeaturedRowProps {
  featured: NonNullable<PublicFeaturedSlotResponse>;
  locale: string;
}

/**
 * plan/49 CM-T48: up to 4 products chosen by the admin above the normal results. The cards do not
 * morph into the product page: the same product can also be in the results below, and a
 * view-transition name may exist only once per page.
 */
export function FeaturedRow({ featured, locale }: FeaturedRowProps) {
  const t = useTranslations('catalog.campaigns.slots');
  return (
    <Surface
      as="section"
      variant="raised"
      padding="sm"
      aria-labelledby="featured-row-title"
      className="flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="featured-row-title" className="text-h3 text-foreground">
          {featured.title
            ? localized(featured.title, locale, t('featuredHeading'))
            : t('featuredHeading')}
        </h2>
        <StatusBadge>{t('featuredBadge')}</StatusBadge>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {featured.products.map((product) => (
          <ProductCard key={product.productId} product={product} locale={locale} priority />
        ))}
      </div>
    </Surface>
  );
}
