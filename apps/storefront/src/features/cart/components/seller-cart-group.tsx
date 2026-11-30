'use client';

import { useTranslations } from 'next-intl';
import { Store } from 'lucide-react';
import {
  formatMoney,
  type AppliedSpendTierView,
  type CartLineItem as CartLineItemType,
  type SpendTierNudgeView,
} from '@shopnetic/contracts';
import { Surface } from '@shopnetic/ui';
import { NumberRoll } from '@shopnetic/ui/motion';
import { CartLineItem } from './cart-line-item';
import { SpendTierBannerList } from './spend-tier-nudge';

interface SellerCartGroupProps {
  sellerId: string;
  sellerName: string;
  subtotalMinor: number;
  currency: 'USD';
  items: CartLineItemType[];
  locale: string;
  appliedTiers?: readonly AppliedSpendTierView[];
  tierNudges?: readonly SpendTierNudgeView[];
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
  currency,
  items,
  locale,
  appliedTiers = [],
  tierNudges = [],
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
            value={subtotalMinor}
            format={(n) => formatMoney(n, currency, locale)}
            className="font-semibold text-foreground"
          />
        </div>
      </div>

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
          />
        ))}
      </div>
    </Surface>
  );
}
