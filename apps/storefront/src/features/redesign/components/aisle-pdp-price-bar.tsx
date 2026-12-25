'use client';

import { usePdpSelection } from '@/features/catalog/pdp/pdp-selection';
import {
  buyBoxOffer,
  compareAtPriceMinor,
  effectivePriceMinor,
} from '@/features/catalog/pdp/variant-model';
import { AislePrice } from './aisle-price';

/**
 * Hero condensed PDP price synchronized with selected variant & buy-box offer
 * (plan/54 SR3, SR-P16/SR-T15).
 */
export function AislePdpPriceBar() {
  const { variant, locale } = usePdpSelection();
  const offer = variant ? buyBoxOffer(variant) : undefined;
  if (!offer) return null;

  const current = effectivePriceMinor(offer);
  const compareAt = compareAtPriceMinor(offer);

  return (
    <div className="flex flex-wrap items-end gap-4">
      <AislePrice
        amountMinor={current}
        currency={offer.currency}
        compareAtMinor={compareAt}
        locale={locale}
        size="xl"
      />
    </div>
  );
}
