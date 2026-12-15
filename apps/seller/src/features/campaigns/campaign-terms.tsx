'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerCampaign } from '@shopnetic/contracts';
import { dateTime, percentOf } from './campaign-display';

/** The rules a seller agrees to by joining. */
export function CampaignTerms({
  campaign: c,
  locale,
}: {
  campaign: SellerCampaign;
  locale: string;
}) {
  const t = useTranslations('campaigns.terms');
  const term = (label: string, value: ReactNode) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value}</dd>
    </div>
  );
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {term(t('dates'), `${dateTime(c.startsAt, locale)} – ${dateTime(c.endsAt, locale)}`)}
      {term(t('close'), dateTime(c.applicationsCloseAt, locale))}
      {term(t('discount'), t('discountValue', { percent: percentOf(c.minDiscountBps) }))}
      {term(
        t('share'),
        c.platformShareBps === 0
          ? t('shareSeller')
          : t('shareValue', {
              platform: percentOf(c.platformShareBps),
              seller: percentOf(10_000 - c.platformShareBps),
            }),
      )}
      {term(
        t('scope'),
        c.categories.length === 0
          ? t('allCategories')
          : c.categories.map((k) => k.name.en).join(', '),
      )}
    </dl>
  );
}
