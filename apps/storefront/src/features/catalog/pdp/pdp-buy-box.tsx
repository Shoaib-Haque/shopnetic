'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ShieldCheck, ShoppingCart, Store, Truck } from 'lucide-react';
import { formatMoney, type StorefrontProductOffer } from '@shopnetic/contracts';
import { Button, PriceTag, StatusBadge } from '@shopnetic/ui';
import { usePdpSelection } from './pdp-selection';
import { buyBoxOffer, effectivePriceMinor } from './variant-model';

/** Stock at or below this shows "Only N left" (urgency, plan/04). */
const LOW_STOCK = 5;

const CONDITION_KEYS = [
  'new',
  'refurbished_like_new',
  'refurbished_good',
  'used_like_new',
  'used_good',
  'used_fair',
] as const;
type ConditionKey = (typeof CONDITION_KEYS)[number];
const isConditionKey = (c: string): c is ConditionKey =>
  (CONDITION_KEYS as readonly string[]).includes(c);

function formatSaleEndDate(isoString: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(isoString));
  } catch {
    return isoString.slice(0, 10);
  }
}

function SellerName({ offer, locale }: { offer: StorefrontProductOffer; locale: string }) {
  const t = useTranslations('catalog.pdp');
  return (
    <span className="inline-flex items-center gap-1">
      {offer.sellerSlug ? (
        <Link
          href={`/${locale}/shop/${offer.sellerSlug}`}
          className="font-medium text-primary hover:underline"
        >
          {offer.sellerName}
        </Link>
      ) : (
        <span className="font-medium">{offer.sellerName}</span>
      )}
      {offer.isSellerVerified && (
        <ShieldCheck className="h-4 w-4 text-success" role="img" aria-label={t('verifiedBadge')} />
      )}
    </span>
  );
}

/** Price, stock, delivery, seller and the (not yet live) cart CTA for the selected variant. */
export function PdpBuyBox() {
  const t = useTranslations('catalog.pdp');
  const { variant, locale } = usePdpSelection();
  const offer = buyBoxOffer(variant);
  const others = (variant?.offers ?? []).filter((o) => o.id !== offer?.id);
  const conditionLabel = (c: string) => (isConditionKey(c) ? t(`conditions.${c}`) : c);

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4 shadow-sm">
      {offer ? (
        <>
          <div className="flex flex-col gap-1">
            <PriceTag
              amountMinor={effectivePriceMinor(offer)}
              compareAtMinor={offer.salePriceMinor != null ? offer.priceMinor : null}
              compareAtLabel={t('listPrice')}
              currency={offer.currency}
              locale={locale}
              size="lg"
            />
            {offer.saleEndsAt && (
              <p className="text-xs font-medium text-warning">
                {t('saleEnds', { date: formatSaleEndDate(offer.saleEndsAt, locale) })}
              </p>
            )}
            {offer.inStock ? (
              <p className="text-sm font-semibold text-success">
                {offer.availableQuantity > 0 && offer.availableQuantity <= LOW_STOCK
                  ? t('lowStock', { count: offer.availableQuantity })
                  : t('inStock')}
              </p>
            ) : (
              <p className="text-sm font-semibold text-destructive">{t('outOfStock')}</p>
            )}
          </div>

          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <Truck className="h-4 w-4" aria-hidden="true" />
              {t('delivery')}
            </dt>
            <dd>{t('shipsIn', { days: offer.handlingDays })}</dd>
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <Store className="h-4 w-4" aria-hidden="true" />
              {t('soldBy')}
            </dt>
            <dd>
              <SellerName offer={offer} locale={locale} />
            </dd>
            <dt className="text-muted-foreground">{t('condition')}</dt>
            <dd>{conditionLabel(offer.condition)}</dd>
          </dl>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{t('noOffers')}</p>
      )}

      <div className="flex flex-col items-center gap-2">
        {/* Cart/checkout is phase 2 of the roadmap; the CTA is visibly present but inert. */}
        <Button
          disabled
          aria-disabled="true"
          className="h-11 w-full rounded-full text-sm font-semibold"
        >
          <ShoppingCart className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('addToCart')}
        </Button>
        <StatusBadge tone="neutral">{t('comingSoon')}</StatusBadge>
      </div>

      {others.length > 0 && (
        // Native disclosure: works before hydration and without JS.
        <details className="group border-t pt-3 text-sm">
          <summary className="cursor-pointer list-none font-medium text-primary hover:underline [&::-webkit-details-marker]:hidden">
            {t('otherOffersCount', {
              count: others.length,
              price: formatMoney(
                Math.min(...others.map(effectivePriceMinor)),
                others[0]?.currency,
                locale,
              ),
            })}
          </summary>
          <ul className="mt-2 divide-y">
            {others.map((o) => (
              <li key={o.id} className="flex items-start justify-between gap-3 py-2">
                <div className="flex flex-col gap-0.5">
                  <SellerName offer={o} locale={locale} />
                  <span className="text-xs text-muted-foreground">
                    {conditionLabel(o.condition)} · {t('shipsIn', { days: o.handlingDays })}
                    {!o.inStock && ` · ${t('outOfStock')}`}
                  </span>
                </div>
                <PriceTag
                  amountMinor={effectivePriceMinor(o)}
                  currency={o.currency}
                  locale={locale}
                  size="sm"
                />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
