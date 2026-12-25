import { useTranslations } from 'next-intl';
import type { PublicFeaturedSlotResponse } from '@shopnetic/contracts';
import { StatusBadge, Surface } from '@shopnetic/ui';
import { AisleProductTile } from '@/features/redesign/components/aisle-product-tile';
import { ProductCard } from '@/features/catalog/components/product-card';
import { localized } from '@/lib/localized';

interface FeaturedRowProps {
  featured: NonNullable<PublicFeaturedSlotResponse>;
  locale: string;
  /** The redesign (plan/54): colour tiles on the page, no card around them. */
  aisles?: boolean;
}

/**
 * plan/49 CM-T48: up to 4 products chosen by the admin above the normal results. The cards do not
 * morph into the product page: the same product can also be in the results below, and a
 * view-transition name may exist only once per page.
 */
export function FeaturedRow({ featured, locale, aisles = false }: FeaturedRowProps) {
  const t = useTranslations('catalog.campaigns.slots');
  const title = featured.title
    ? localized(featured.title, locale, t('featuredHeading'))
    : t('featuredHeading');

  if (aisles) {
    return (
      <section aria-labelledby="featured-row-title" className="flex flex-col gap-4 pb-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 id="featured-row-title" className="aisle-heading text-2xl text-[var(--ink)]">
            {title}
          </h2>
          <StatusBadge>{t('featuredBadge')}</StatusBadge>
        </div>
        <ul className="aisle-quilt aisle-quilt-gap">
          {featured.products.map((product) => (
            <li key={product.productId}>
              <AisleProductTile product={product} locale={locale} priority />
            </li>
          ))}
        </ul>
      </section>
    );
  }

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
          {title}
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
