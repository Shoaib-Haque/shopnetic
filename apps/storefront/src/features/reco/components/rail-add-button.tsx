'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SearchDocument } from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { addOfferToCart } from '../cart-add';

/**
 * plan/52 RC3/RC4: "Add to cart" under a suggestion card (cart "You may also like", Orders "Buy
 * again"). Adds the card's buy box offer once per click; offline is refused with its own line.
 */
export function RailAddButton({
  product,
  onAdded,
  disabled = false,
}: {
  product: SearchDocument;
  onAdded?: () => Promise<void> | void;
  disabled?: boolean;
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
      const outcome = await addOfferToCart(offerId);
      if (outcome === 'added') {
        notify.saved(t('added'));
        await onAdded?.();
      } else {
        notify.error(outcome === 'gone' ? t('gone') : t('addFailed'));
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
