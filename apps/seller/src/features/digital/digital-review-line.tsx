'use client';

import { useTranslations } from 'next-intl';
import type { DigitalOffer } from '@shopnetic/contracts';
import { StatusBadge } from '@shopnetic/ui';

/** Where the staff review of a digital offer stands (plan/51 DG-T28). */
export function DigitalReviewLine({ offer }: { offer: DigitalOffer }) {
  const t = useTranslations('offers.digital.review');
  return (
    <div className="space-y-1 rounded-md border border-border px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        {offer.review === 'approved' ? (
          <StatusBadge tone="success">{t('approved')}</StatusBadge>
        ) : offer.review === 'not_approved' ? (
          <StatusBadge tone="danger">{t('notApproved')}</StatusBadge>
        ) : (
          <StatusBadge tone="warning">{t('waiting')}</StatusBadge>
        )}
        <span className="text-xs text-muted-foreground">
          {offer.sellable ? t('sellable') : t(`notSellable.${offer.productKind}`)}
        </span>
      </div>
      {offer.review === 'not_approved' && offer.reviewNote ? (
        <p className="text-xs">{t('note', { note: offer.reviewNote })}</p>
      ) : offer.review === 'waiting' ? (
        <p className="text-xs text-muted-foreground">{t('waitingHint')}</p>
      ) : null}
    </div>
  );
}
