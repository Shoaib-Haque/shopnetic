'use client';

import { useTranslations } from 'next-intl';
import { Store } from 'lucide-react';
import { formatMoney, type CartLineItem as CartLineItemType } from '@shopnetic/contracts';
import { CartLineItem } from './cart-line-item';

interface SellerCartGroupProps {
  sellerId: string;
  sellerName: string;
  subtotalMinor: number;
  currency: 'USD';
  items: CartLineItemType[];
  locale: string;
  onUpdateQty: (id: string, qty: number, expectedUpdatedAt: string) => Promise<void>;
  onRemove: (id: string) => void;
  onSaveForLater: (id: string) => Promise<void>;
  onAcknowledgeAlert: (alertId: string) => Promise<void>;
  isBusy?: boolean;
  /** Lines with a request in flight (per-line spinner). */
  busyItemIds?: ReadonlySet<string>;
}

export function SellerCartGroup({
  sellerName,
  subtotalMinor,
  currency,
  items,
  locale,
  onUpdateQty,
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
    <div className="rounded-lg border border-border bg-card p-4 shadow-2xs sm:p-5">
      {/* Group Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Store className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span className="text-sm font-semibold text-foreground">
            {t('soldBy')}: <span className="text-primary">{sellerName}</span>
          </span>
        </div>

        {/* Per-seller Subtotal */}
        <div className="text-xs font-medium text-muted-foreground sm:text-sm">
          {t('sellerSubtotal')}:{' '}
          <span className="font-semibold text-foreground">
            {formatMoney(subtotalMinor, currency, locale)}
          </span>
        </div>
      </div>

      {/* Items in Seller Group */}
      <div className="divide-y divide-border">
        {items.map((item) => (
          <CartLineItem
            key={item.id}
            item={item}
            locale={locale}
            onUpdateQty={onUpdateQty}
            onRemove={onRemove}
            onSaveForLater={onSaveForLater}
            onAcknowledgeAlert={onAcknowledgeAlert}
            isBusy={isBusy}
            isSaving={busyItemIds?.has(item.id) ?? false}
          />
        ))}
      </div>
    </div>
  );
}
