'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Store, Truck } from 'lucide-react';
import {
  formatMoney,
  formatDeliverBy,
  type AppliedDealView,
  type CartShipping,
  type AppliedSpendTierView,
  type DealNudgeView,
  type CartLineItem as CartLineItemType,
  type SpendTierNudgeView,
  type VolumeNudgeView,
} from '@shopnetic/contracts';
import { Surface } from '@shopnetic/ui';
import { NumberRoll } from '@shopnetic/ui/motion';
import { CartLineItem } from './cart-line-item';
import { SpendTierBannerList } from './spend-tier-nudge';
import { DealBannerList } from './deal-banner';

interface SellerCartGroupProps {
  sellerId: string;
  sellerName: string;
  subtotalMinor: number;
  /** Deal and seller-tier savings of this group; the header shows the subtotal after them. */
  savingsMinor?: number;
  /** Fee and delivery day to the default address (plan/50 SH-T7, SH-T11). */
  shipping?: CartShipping | null;
  /** What is missing for free shipping (plan/54 SR-D21 M2). */
  freeShipping?: ReactNode;
  /** Optional replacement for the "Enter your address at checkout" hint when a ZIP estimate is active. */
  shippingHint?: ReactNode;
  currency: 'USD';
  items: CartLineItemType[];
  locale: string;
  appliedTiers?: readonly AppliedSpendTierView[];
  tierNudges?: readonly SpendTierNudgeView[];
  appliedDeals?: readonly AppliedDealView[];
  dealNudges?: readonly DealNudgeView[];
  /** C5: "Add 2 more to save 10%" under the first line of a product (VP9). */
  volumeNudges?: readonly VolumeNudgeView[];
  onUpdateQty: (id: string, qty: number, expectedUpdatedAt: string) => Promise<void>;
  onPreviewQty?: ((id: string, qty: number) => void) | undefined;
  onRemove: (id: string) => void;
  onSaveForLater: (id: string) => Promise<void>;
  onAcknowledgeAlert: (alertId: string) => Promise<void>;
  isBusy?: boolean;
  /** Lines with a request in flight (per-line spinner). */
  busyItemIds?: ReadonlySet<string>;
}

export function SellerCartGroup({
  sellerId,
  sellerName,
  subtotalMinor,
  savingsMinor = 0,
  shipping = null,
  freeShipping = null,
  shippingHint = null,
  currency,
  items,
  locale,
  appliedTiers = [],
  tierNudges = [],
  appliedDeals = [],
  dealNudges = [],
  volumeNudges = [],
  onUpdateQty,
  onPreviewQty,
  onRemove,
  onSaveForLater,
  onAcknowledgeAlert,
  isBusy = false,
  busyItemIds,
}: SellerCartGroupProps) {
  const t = useTranslations('cart.sellerGroup');

  if (items.length === 0) {
    return null;
  }

  return (
    <Surface as="section" variant="raised" padding="md">
      {/* Group header: seller name (h3) + per-seller subtotal (plan/40 section 5.5). */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <h2 className="flex items-center gap-2 text-h3 text-foreground">
          <Store className="size-5 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">{t('soldBy')}: </span>
          {sellerName}
        </h2>
        <div className="text-body-sm text-muted-foreground">
          {t('sellerSubtotal')}:{' '}
          <NumberRoll
            value={Math.max(0, subtotalMinor - savingsMinor)}
            format={(n) => formatMoney(n, currency, locale)}
            className="font-semibold text-foreground"
          />
        </div>
      </div>

      <p className="flex flex-wrap items-center gap-x-1.5 pt-3 text-body-sm text-muted-foreground">
        <Truck className="size-4 shrink-0" aria-hidden="true" />
        {items.length > 0 && items.every((i) => i.digital) ? (
          t('digitalNoShipping')
        ) : !shipping ? (
          (shippingHint ?? t('addressForDate'))
        ) : !shipping.delivers ? (
          <span className="text-destructive">{t('notDelivered')}</span>
        ) : (
          <>
            <span>{t('shipping')}</span>
            {shipping.fullFeeMinor > shipping.feeMinor && (
              <s>{formatMoney(shipping.fullFeeMinor, currency, locale)}</s>
            )}
            <span className="font-medium text-foreground">
              {shipping.feeMinor === 0
                ? t('free')
                : formatMoney(shipping.feeMinor, currency, locale)}
            </span>
            {shipping.deliverBy && (
              <span>· {t('deliverBy', { date: formatDeliverBy(shipping.deliverBy, locale) })}</span>
            )}
          </>
        )}
      </p>

      {freeShipping}

      {/* C4 deals come before tiers, the order they apply in (BG7). */}
      {(appliedDeals.length > 0 || dealNudges.length > 0) && (
        <div className="pt-3">
          <DealBannerList
            applied={appliedDeals}
            nudges={dealNudges}
            locale={locale}
            currency={currency}
          />
        </div>
      )}

      {(appliedTiers.length > 0 || tierNudges.length > 0) && (
        <div className="pt-3">
          <SpendTierBannerList
            applied={appliedTiers}
            nudges={tierNudges}
            locale={locale}
            currency={currency}
            subtotalBySeller={new Map([[sellerId, subtotalMinor]])}
          />
        </div>
      )}

      <div className="divide-y divide-border">
        {items.map((item) => (
          <CartLineItem
            key={item.id}
            item={item}
            locale={locale}
            onUpdateQty={onUpdateQty}
            onPreviewQty={onPreviewQty}
            onRemove={onRemove}
            onSaveForLater={onSaveForLater}
            onAcknowledgeAlert={onAcknowledgeAlert}
            isBusy={isBusy}
            isSaving={busyItemIds?.has(item.id) ?? false}
            volumeNudge={volumeNudges.find((n) => n.lineId === item.id)}
          />
        ))}
      </div>
    </Surface>
  );
}
