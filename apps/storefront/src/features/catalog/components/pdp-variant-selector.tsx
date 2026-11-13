'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ChevronDown, ChevronUp, ShieldCheck, ShoppingCart, Store, Truck } from 'lucide-react';
import type {
  StorefrontProductDetail,
  StorefrontVariant,
  StorefrontProductOffer,
} from '@shopnetic/contracts';
import { formatMoney } from '@shopnetic/contracts';
import { Button, StatusBadge } from '@shopnetic/ui';

interface PdpVariantSelectorProps {
  product: StorefrontProductDetail;
  locale: string;
}

export function PdpVariantSelector({ product, locale }: PdpVariantSelectorProps) {
  const t = useTranslations('catalog.pdp');
  const variants = product.variants;

  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    product.selectedVariantId || variants[0]?.id || '',
  );
  const [showOtherOffers, setShowOtherOffers] = useState(false);

  const currentVariant: StorefrontVariant | undefined =
    variants.find((v) => v.id === selectedVariantId) || variants[0];

  const offers = currentVariant?.offers ?? [];
  const buyBoxOffer: StorefrontProductOffer | undefined =
    offers.find((o) => o.id === currentVariant?.buyBoxOfferId) || offers[0];

  const otherOffers = offers.filter((o) => o.id !== buyBoxOffer?.id);

  // Group option types across all variants
  const optionTypesMap = new Map<
    string,
    {
      code: string;
      name: string;
      values: Map<string, { code: string; name: string; hexColor: string | null }>;
    }
  >();

  for (const variant of variants) {
    for (const ov of variant.optionValues) {
      if (!optionTypesMap.has(ov.optionTypeCode)) {
        const typeName =
          ov.optionTypeName[locale] || Object.values(ov.optionTypeName)[0] || ov.optionTypeCode;
        optionTypesMap.set(ov.optionTypeCode, {
          code: ov.optionTypeCode,
          name: typeName,
          values: new Map(),
        });
      }
      const entry = optionTypesMap.get(ov.optionTypeCode)!;
      const valName =
        ov.optionValueName[locale] || Object.values(ov.optionValueName)[0] || ov.optionValueCode;
      if (!entry.values.has(ov.optionValueCode)) {
        entry.values.set(ov.optionValueCode, {
          code: ov.optionValueCode,
          name: valName,
          hexColor: ov.hexColor,
        });
      }
    }
  }

  const optionGroups = Array.from(optionTypesMap.values());

  const handleSelectOptionValue = (typeCode: string, valueCode: string) => {
    // Find variant that matches this selection and closest to current selection
    const matching = variants.find((v) =>
      v.optionValues.some(
        (ov) => ov.optionTypeCode === typeCode && ov.optionValueCode === valueCode,
      ),
    );
    if (matching) {
      setSelectedVariantId(matching.id);
    }
  };

  const currentPriceMinor =
    buyBoxOffer?.salePriceMinor ?? buyBoxOffer?.priceMinor ?? currentVariant?.buyBoxPriceMinor;
  const priceDisplay =
    currentPriceMinor != null
      ? formatMoney(currentPriceMinor, buyBoxOffer?.currency || product.currency)
      : null;

  return (
    <div className="flex flex-col gap-6">
      {/* Price & Winning Offer Header */}
      <div className="space-y-1">
        <div className="flex items-baseline gap-3">
          {priceDisplay ? (
            <span className="text-3xl font-extrabold text-foreground tracking-tight">
              {priceDisplay}
            </span>
          ) : (
            <span className="text-xl font-semibold text-muted-foreground">Unlisted</span>
          )}

          {buyBoxOffer?.salePriceMinor != null && (
            <span className="text-sm text-muted-foreground line-through">
              {formatMoney(buyBoxOffer.priceMinor, buyBoxOffer.currency)}
            </span>
          )}
        </div>

        <div>
          {currentVariant?.inStock ? (
            <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-500">
              {t('inStock')}
            </span>
          ) : (
            <span className="text-sm font-semibold text-rose-600 dark:text-rose-500">
              {t('outOfStock')}
            </span>
          )}
        </div>
      </div>

      {/* Option Values / Variant Axes Picker */}
      {optionGroups.length > 0 && (
        <div className="space-y-4 pt-2 border-t">
          {optionGroups.map((group) => {
            const currentSelectedValue = currentVariant?.optionValues.find(
              (ov) => ov.optionTypeCode === group.code,
            )?.optionValueCode;

            return (
              <div key={group.code} className="space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-foreground">{group.name}</span>
                  {currentSelectedValue && (
                    <span className="text-muted-foreground font-mono">{currentSelectedValue}</span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {Array.from(group.values.values()).map((val) => {
                    const isSelected = val.code === currentSelectedValue;
                    return (
                      <button
                        key={val.code}
                        type="button"
                        onClick={() => handleSelectOptionValue(group.code, val.code)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border font-medium transition-all ${
                          isSelected
                            ? 'border-primary bg-primary/10 text-primary ring-1 ring-primary'
                            : 'border-border/70 bg-card hover:bg-muted/50 text-foreground'
                        }`}
                      >
                        {val.hexColor && (
                          <span
                            className="h-3 w-3 rounded-full border border-black/10 shrink-0"
                            style={{ backgroundColor: val.hexColor }}
                          />
                        )}
                        <span>{val.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Buy Box Card */}
      <div className="rounded-xl border bg-card p-5 shadow-sm space-y-4">
        {buyBoxOffer ? (
          <div className="space-y-3">
            {/* Merchant / Seller Attribution */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">{t('soldBy')}</span>
              <div className="flex items-center gap-1.5">
                {buyBoxOffer.sellerSlug ? (
                  <Link
                    href={`/${locale}/shop/${buyBoxOffer.sellerSlug}`}
                    className="font-semibold text-foreground hover:text-primary transition-colors inline-flex items-center gap-1"
                  >
                    <Store className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{buyBoxOffer.sellerName}</span>
                  </Link>
                ) : (
                  <span className="font-semibold text-foreground">{buyBoxOffer.sellerName}</span>
                )}
                {buyBoxOffer.isSellerVerified && (
                  <span title={t('verifiedBadge')}>
                    <ShieldCheck className="h-4 w-4 text-emerald-600 inline" />
                  </span>
                )}
              </div>
            </div>

            {/* Delivery / Shipping Guarantee */}
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Truck className="h-4 w-4 shrink-0" />
              <span>{t('shipsIn', { days: buyBoxOffer.handlingDays })}</span>
            </div>

            {/* Condition badge */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">{t('condition')}</span>
              <span className="font-medium capitalize text-foreground">
                {buyBoxOffer.condition}
              </span>
            </div>
          </div>
        ) : (
          <div className="py-2 text-xs text-muted-foreground">
            No active sellers currently offer this variant.
          </div>
        )}

        {/* Add to Cart non-negotiable disabled state */}
        <div className="pt-2 space-y-2">
          <Button
            disabled
            className="w-full h-11 text-sm font-semibold opacity-70 cursor-not-allowed"
          >
            <ShoppingCart className="mr-2 h-4 w-4" />
            {t('addToCart')}
          </Button>
          <div className="flex justify-center">
            <StatusBadge tone="neutral">{t('comingSoon')}</StatusBadge>
          </div>
        </div>
      </div>

      {/* Collapsible Other Competitor Offers */}
      {otherOffers.length > 0 && (
        <div className="rounded-xl border border-border/80 bg-muted/10 p-4 space-y-3">
          <button
            type="button"
            onClick={() => setShowOtherOffers(!showOtherOffers)}
            className="w-full flex items-center justify-between text-xs font-semibold text-foreground hover:text-primary transition-colors"
          >
            <span>
              {t('otherOffersCount', {
                count: otherOffers.length,
                price: formatMoney(
                  Math.min(...otherOffers.map((o) => o.salePriceMinor ?? o.priceMinor)),
                  product.currency,
                ),
              })}
            </span>
            {showOtherOffers ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {showOtherOffers && (
            <div className="divide-y divide-border/60 pt-2 space-y-2">
              {otherOffers.map((offer) => (
                <div
                  key={offer.id}
                  className="pt-2 first:pt-0 flex items-center justify-between text-xs"
                >
                  <div>
                    <div className="flex items-center gap-1 font-medium text-foreground">
                      {offer.sellerSlug ? (
                        <Link
                          href={`/${locale}/shop/${offer.sellerSlug}`}
                          className="hover:underline text-foreground"
                        >
                          {offer.sellerName}
                        </Link>
                      ) : (
                        <span>{offer.sellerName}</span>
                      )}
                      {offer.isSellerVerified && (
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 inline" />
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      Ships in {offer.handlingDays}d · {offer.condition}
                    </p>
                  </div>

                  <div className="text-right">
                    <span className="font-bold text-foreground">
                      {formatMoney(offer.salePriceMinor ?? offer.priceMinor, offer.currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
