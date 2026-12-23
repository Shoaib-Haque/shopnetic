import { getTranslations } from 'next-intl/server';
import type { SearchDocument } from '@shopnetic/contracts';
import { Carousel, SectionHeader } from '@shopnetic/ui';
import { ProductCard } from './product-card';
import { ProductRailFrame } from './product-rail-frame';

interface ProductRailProps {
  title: string;
  subtitle?: string;
  products: SearchDocument[];
  locale: string;
  viewAllHref?: string;
  /** First rail on the page gets eager images (LCP, plan/28 section 7). */
  priority?: boolean;
  /**
   * `card` (default): its own white card (PDP and other pages).
   * `band`: no card — the home page puts each rail in a full-width tonal band
   * with a SectionHeader (plan/40 section 5.2).
   */
  variant?: 'card' | 'band';
  /** Card images morph into the PDP (plan/40 section 6.1); only where a product appears once per page. */
  morph?: boolean;
}

/**
 * Horizontal product rail. Cards are server-rendered and handed to the
 * client `Carousel` as children, so the rail stays crawlable (section C2).
 * Empty rails render nothing (plan/28 section 3).
 */
export async function ProductRail({
  title,
  subtitle,
  products,
  locale,
  viewAllHref,
  priority = false,
  variant = 'card',
  morph = false,
}: ProductRailProps) {
  if (products.length === 0) return null;
  const t = await getTranslations('common.carousel');
  const tRails = await getTranslations('catalog.rails');

  if (variant === 'band') {
    return (
      <div>
        <SectionHeader
          title={title}
          subtitle={subtitle}
          {...(viewAllHref ? { action: { href: viewAllHref, label: tRails('viewAll') } } : {})}
        />
        <Carousel
          ariaLabel={title}
          prevLabel={t('prev')}
          nextLabel={t('next')}
          slideClassName="basis-[46%] sm:basis-1/3 lg:basis-1/4"
        >
          {products.map((product, i) => (
            <ProductCard
              key={product.id}
              product={product}
              locale={locale}
              priority={priority && i < 4}
              morph={morph}
            />
          ))}
        </Carousel>
      </div>
    );
  }

  return (
    <ProductRailFrame
      title={title}
      {...(subtitle ? { subtitle } : {})}
      {...(viewAllHref ? { viewAll: { href: viewAllHref, label: tRails('viewAll') } } : {})}
      prevLabel={t('prev')}
      nextLabel={t('next')}
    >
      {products.map((product, i) => (
        <ProductCard
          key={product.id}
          product={product}
          locale={locale}
          priority={priority && i < 4}
          morph={morph}
        />
      ))}
    </ProductRailFrame>
  );
}
