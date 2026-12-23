'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { formatMoney } from '@shopnetic/contracts';
import { Button, notify } from '@shopnetic/ui';
import { addOfferToCart } from '../cart-add';

interface AddBothButtonProps {
  /** The buy box offer of this page's product and of the first "bought together" product. */
  offerIds: readonly [string, string];
  /** The suggestion's title, so the buyer knows which card is added. */
  partnerTitle: string;
  totalMinor: number;
  currency: string;
  locale: string;
}

/**
 * plan/52 RC-T32: "Add both to cart" under "Frequently bought together". Adds this product and
 * the first suggestion, one request each; a second click while adding does nothing (F5).
 */
export function AddBothButton({
  offerIds,
  partnerTitle,
  totalMinor,
  currency,
  locale,
}: AddBothButtonProps) {
  const t = useTranslations('common.reco.together');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const onClick = async () => {
    if (running.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      notify.error(t('offline'));
      return;
    }
    running.current = true;
    setBusy(true);
    try {
      const outcomes = [];
      for (const offerId of offerIds) outcomes.push(await addOfferToCart(offerId));
      const added = outcomes.filter((o) => o === 'added').length;
      if (added === offerIds.length) notify.saved(t('added'));
      else if (added > 0) notify.error(t('addedOne'));
      else notify.error(outcomes.includes('gone') ? t('gone') : t('failed'));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-background p-4 shadow-sm">
      <p className="text-body-sm">
        <span className="font-medium">{t('with', { title: partnerTitle })}</span>{' '}
        <span className="text-muted-foreground">
          {t('total', { total: formatMoney(totalMinor, currency, locale) })}
        </span>
      </p>
      <Button onClick={() => void onClick()} loading={busy} loadingText={t('adding')}>
        {t('addBoth')}
      </Button>
    </div>
  );
}
