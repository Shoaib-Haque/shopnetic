'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { formatMoney, type RecoCompareResponse } from '@shopnetic/contracts';
import { DUMMY_MEDIA_PLACEHOLDER, RatingStars, StatusBadge } from '@shopnetic/ui';
import { AisleSafeImage } from '@/features/redesign/components/aisle-safe-image';
import { localized } from '@/lib/localized';
import { fetchCompare } from '../reco-api';
import { RailTracker } from './rail-tracker';

type CompareProduct = RecoCompareResponse['products'][number];

/**
 * plan/52 RC-T27, RC-T32: "Compare with similar items" on a product page — this product first,
 * then up to 3 similar ones: price, rating, delivery to the buyer's default address, seller and
 * the category's main attributes. Fetched from the browser (the delivery row needs the buyer);
 * fewer than 2 products, a failure or offline → nothing. On a phone only the table scrolls sideways.
 */
export function CompareTable({ productId, locale }: { productId: string; locale: string }) {
  const t = useTranslations('common.reco.compare');
  const tRails = useTranslations('common.reco.rails');
  const [table, setTable] = useState<RecoCompareResponse | null>(null);

  useEffect(() => {
    let live = true;
    void fetchCompare(productId).then((answer) => {
      if (live) setTable(answer);
    });
    return () => {
      live = false;
    };
  }, [productId]);

  if (!table || table.products.length < 2) return null;
  const title = tRails('compare');

  const delivery = (p: CompareProduct): string => {
    if (p.delivery === 'instant') return t('deliveryInstant');
    if (!p.delivery) return t('deliveryVaries');
    if (!p.delivery.delivers) return t('deliveryNone');
    const { daysMin, daysMax } = p.delivery;
    return daysMin === daysMax
      ? t('deliveryDay', { min: daysMin })
      : t('deliveryRange', { min: daysMin, max: daysMax });
  };

  const others = table.products.filter((p) => p.product.productId !== productId);
  return (
    <RailTracker
      rail="compare"
      surface="pdp"
      products={others.map((p) => ({ productId: p.product.productId, slug: p.product.slug }))}
    >
      <section
        aria-labelledby="reco-compare-title"
        className="rounded-md bg-background p-4 shadow-sm sm:p-5"
      >
        <h2 id="reco-compare-title" className="mb-3 text-lg font-bold tracking-tight sm:text-xl">
          {title}
        </h2>
        <div className="overflow-x-auto" tabIndex={0} aria-label={t('caption')}>
          <table className="w-full min-w-[36rem] table-fixed border-collapse text-body-sm">
            <caption className="sr-only">{t('caption')}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-32 p-2 text-left align-bottom">
                  <span className="sr-only">{t('feature')}</span>
                </th>
                {table.products.map(({ product }) => (
                  <th key={product.productId} scope="col" className="p-2 text-left align-top">
                    <Link
                      href={`/${locale}/p/${product.slug}`}
                      className="group flex flex-col gap-2 rounded-card focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      <span className="mx-auto flex aspect-square w-full max-w-36 items-center justify-center overflow-hidden rounded-card bg-surface-sunken">
                        {product.primaryImageUrl ? (
                          <AisleSafeImage
                            src={product.primaryImageUrl}
                            srcSet={product.primaryImageSrcSet}
                            alt=""
                            // The box is `max-w-36`, so 144 px at most.
                            sizes="144px"
                            className="h-full w-full object-contain p-2"
                          />
                        ) : (
                          <img
                            src={DUMMY_MEDIA_PLACEHOLDER}
                            alt=""
                            className="h-full w-full object-contain p-4 opacity-60"
                          />
                        )}
                      </span>
                      <span className="line-clamp-2 font-medium text-foreground group-hover:text-primary">
                        {product.title}
                      </span>
                    </Link>
                    {product.productId === productId && (
                      <span className="mt-1 inline-block">
                        <StatusBadge tone="neutral">{t('thisItem')}</StatusBadge>
                      </span>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <Row label={t('price')}>
                {table.products.map(({ product }) => (
                  <td key={product.productId} className="p-2 font-semibold">
                    {product.buyBoxPriceMinor == null
                      ? t('noValue')
                      : formatMoney(product.buyBoxPriceMinor, product.buyBoxCurrency, locale)}
                  </td>
                ))}
              </Row>
              <Row label={t('rating')}>
                {table.products.map(({ product }) => (
                  <td key={product.productId} className="p-2">
                    {product.ratingCount > 0 ? (
                      <RatingStars
                        value={product.ratingAvg}
                        count={product.ratingCount}
                        size="sm"
                        label={t('ratingStars', { value: product.ratingAvg.toFixed(1) })}
                      />
                    ) : (
                      <span className="text-muted-foreground">{t('noRatings')}</span>
                    )}
                  </td>
                ))}
              </Row>
              <Row label={t('delivery')}>
                {table.products.map((p) => (
                  <td key={p.product.productId} className="p-2">
                    {delivery(p)}
                  </td>
                ))}
              </Row>
              <Row label={t('seller')}>
                {table.products.map(({ product }) => (
                  <td key={product.productId} className="p-2">
                    {product.buyBoxWinningSellerName ?? t('noValue')}
                  </td>
                ))}
              </Row>
              {table.attributes.map((attribute) => (
                <Row key={attribute.optionTypeId} label={localized(attribute.name, locale)}>
                  {table.products.map((p) => {
                    const values = p.values[attribute.optionTypeId] ?? [];
                    return (
                      <td key={p.product.productId} className="p-2">
                        {values.length > 0
                          ? values.map((v) => localized(v, locale)).join(', ')
                          : t('noValue')}
                      </td>
                    );
                  })}
                </Row>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </RailTracker>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr className="border-t border-border">
      <th scope="row" className="p-2 text-left font-medium text-muted-foreground">
        {label}
      </th>
      {children}
    </tr>
  );
}
