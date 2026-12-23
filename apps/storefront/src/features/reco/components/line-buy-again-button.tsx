'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RotateCcw } from 'lucide-react';
import { Button, notify } from '@shopnetic/ui';
import { addOfferToCart } from '../cart-add';

/**
 * plan/52 RC-T30: "Buy again" on an order line — adds one of the same offer to the cart. Shown on
 * physical lines (downloads and keys stay in My downloads). An offer that is no longer sold or has
 * no stock says so; a double click adds once; offline is refused with its own line.
 */
export function LineBuyAgainButton({ offerId, title }: { offerId: string; title: string }) {
  const t = useTranslations('common.reco.rails');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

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
      if (outcome === 'added') notify.saved(t('added'));
      else notify.error(outcome === 'gone' ? t('gone') : t('addFailed'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="min-h-11"
      onClick={() => void onClick()}
      loading={busy}
      loadingText={t('adding')}
      aria-label={`${t('buyAgainLine')}: ${title}`}
    >
      <RotateCcw className="size-4" aria-hidden="true" />
      {t('buyAgainLine')}
    </Button>
  );
}
