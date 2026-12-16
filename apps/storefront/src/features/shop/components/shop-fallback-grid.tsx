import { getTranslations } from 'next-intl/server';
import { Info } from 'lucide-react';
import { EmptyState, Surface } from '@shopnetic/ui';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { ProductTile } from '@/features/catalog/components/product-card';
import { Pagination } from '@/features/catalog/listing/pagination';
import { LISTING_GRID_CLASS } from '@/features/catalog/listing/grid';
import { localized } from '@/lib/localized';

interface ShopFallbackGridProps {
  shop: StorefrontSellerProfile;
  locale: string;
  hrefFor: (page: number) => string;
}

/**
 * The shop's products straight from the shop endpoint (database), newest first.
 * Shown when search is down, so a store never looks empty or broken just
 * because the engine is (CODING-RULES section E5). No search/filters here.
 */
export async function ShopFallbackGrid({ shop, locale, hrefFor }: ShopFallbackGridProps) {
  const t = await getTranslations('catalog.seller');

  return (
    <section aria-label={t('products')} className="flex flex-col gap-4">
      <p
        role="status"
        className="flex items-center gap-2 rounded-card bg-surface px-4 py-3 text-body-sm shadow-1"
      >
        <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        {t('fallbackNotice')}
      </p>
      {shop.products.length > 0 ? (
        <ul className={LISTING_GRID_CLASS}>
          {shop.products.map((p, i) => (
            <li key={p.productId}>
              <ProductTile
                locale={locale}
                priority={i < 4}
                data={{
                  slug: p.slug,
                  title: localized(p.titleI18n, locale, p.slug),
                  brandName: p.brandName,
                  imageUrl: p.primaryImageUrl,
                  priceMinor: p.priceMinor,
                  listPriceMinor: p.listPriceMinor,
                  campaign: p.campaignName
                    ? {
                        name: p.campaignName,
                        soldOut: p.campaignSoldOut,
                        type: p.campaignType ?? null,
                        endsAt: p.campaignEndsAt ?? null,
                      }
                    : null,
                  currency: p.currency,
                  inStock: p.inStock,
                  ratingAvg: 0,
                  ratingCount: 0,
                  sellerLine: null,
                }}
              />
            </li>
          ))}
        </ul>
      ) : (
        <Surface className="py-6">
          <EmptyState
            illustration="search"
            title={t('noListingsTitle')}
            description={t('noListings')}
          />
        </Surface>
      )}
      <Pagination page={shop.page} totalPages={shop.totalPages} hrefFor={hrefFor} />
    </section>
  );
}
