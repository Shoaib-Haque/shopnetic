'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RECO_EXCLUDE_MAX, type SearchDocument } from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { addOfferToCart } from '../cart-add';
import { ClientRecoRails } from './client-reco-rails';

interface CartSuggestionsProps {
  /** The cart's lines; the rail leaves their products out and follows them (B1). */
  variantIds: readonly string[];
  locale: string;
  /** Reload the cart after an add, so the line shows and the rail drops the product. */
  onAdded: () => Promise<void> | void;
  disabled?: boolean;
}

/** plan/52 RC-T34: "You may also like" under the cart lines, each card with "Add to cart". */
export function CartSuggestions({ variantIds, locale, onAdded, disabled }: CartSuggestionsProps) {
  const ids = [...new Set(variantIds)].sort().slice(0, RECO_EXCLUDE_MAX);
  return (
    <ClientRecoRails
      query={{ surface: 'cart', variantIds: ids }}
      locale={locale}
      className="mt-8 space-y-6"
      action={(product) => (
        <RailAddButton product={product} onAdded={onAdded} disabled={disabled ?? false} />
      )}
    />
  );
}

function RailAddButton({
  product,
  onAdded,
  disabled,
}: {
  product: SearchDocument;
  onAdded: () => Promise<void> | void;
  disabled: boolean;
}) {
  const t = useTranslations('common.reco.rails');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const offerId = product.buyBoxWinnerOfferId;
  if (!offerId) return null;

  const onClick = async () => {
    if (running.current) return;
    if (!navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      if (await addOfferToCart(offerId)) {
        notify.saved(t('added'));
        await onAdded();
      } else {
        notify.error(t('addFailed'));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <Button
      variant="outline"
      size="sm"
      className="w-full"
      onClick={() => void onClick()}
      loading={busy}
      loadingText={t('adding')}
      disabled={disabled}
      aria-label={`${t('addToCart')}: ${product.title}`}
    >
      {t('addToCart')}
    </Button>
  );
}
