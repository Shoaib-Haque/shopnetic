'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney, type SellerCartGroup } from '@shopnetic/contracts';
import { useZipEstimate } from '../use-zip-estimate';

interface AisleFreeShippingBarProps {
  group: Pick<SellerCartGroup, 'sellerName' | 'shipping' | 'shippingItemsMinor'>;
  locale: string;
}

/**
 * How much is missing for free shipping from one seller (plan/54 SR-D21 M2). Limit and amount are
 * the ones the checkout uses; without an address or ZIP code, or without a limit, nothing shows.
 */
export function AisleFreeShippingBar({ group, locale }: AisleFreeShippingBarProps) {
  const t = useTranslations('cart.freeShipping');
  const { estimate } = useZipEstimate();
  // With an address the cart itself knows the zone.
  const zone = group.shipping ?? estimate;
  const limit = zone?.delivers ? (zone.freeOverMinor ?? 0) : 0;
  const items = group.shippingItemsMinor ?? null;
  const fee = group.shipping?.fullFeeMinor ?? estimate?.feeMinor ?? 0;
  if (limit <= 0 || items === null || fee <= 0) return null;

  const missing = Math.max(0, limit - items);
  const fromZip = !group.shipping && estimate !== null;
  const strong = (chunks: ReactNode) => <strong>{chunks}</strong>;
  return (
    <div className="aisle-free">
      <p>
        {missing > 0
          ? t.rich(fromZip ? 'estimatedMissing' : 'missing', {
              amount: formatMoney(missing, 'USD', locale),
              shop: group.sellerName,
              strong,
            })
          : fromZip
            ? t.rich('estimatedReached', {
                shop: group.sellerName,
                zip: estimate.postalCode,
                strong,
              })
            : t.rich('reached', { shop: group.sellerName, strong })}
      </p>
      {/* The sentence says it all; the bar is only the picture of it. */}
      <div aria-hidden="true" data-full={missing === 0 ? '' : undefined}>
        <i style={{ width: `${Math.min(100, (items / limit) * 100)}%` }} />
      </div>
    </div>
  );
}
