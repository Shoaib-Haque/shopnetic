import { getTranslations } from 'next-intl/server';
import { Info, PackageOpen } from 'lucide-react';
import type { StorefrontSellerProfile } from '@shopnetic/contracts';
import { ProductTile } from '@/features/catalog/components/product-card';
import { Pagination } from '@/features/catalog/listing/pagination';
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
        className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
      >
        <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        {t('fallbackNotice')}
      </p>
      {shop.products.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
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
        <div className="flex flex-col items-center gap-3 rounded-md border border-dashed bg-background px-6 py-16 text-center">
          <PackageOpen className="h-10 w-10 text-muted-foreground/60" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">{t('noListings')}</p>
        </div>
      )}
      <Pagination page={shop.page} totalPages={shop.totalPages} hrefFor={hrefFor} />
    </section>
  );
}
