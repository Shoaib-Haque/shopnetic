'use client';

import { useTranslations } from 'next-intl';
import { Layers } from 'lucide-react';
import { formatMoney, type VolumeNudgeView } from '@shopnetic/contracts';
import { bpsToPercent } from '../volume-percent';

/**
 * C5 (plan/34 VP9): the struck list price and "Volume price −10%" when a volume price set the
 * unit price. Nothing when none did.
 */
export function VolumePriceNote({
  volumeBps,
  listUnitPriceMinor,
  locale,
  currency = 'USD',
}: {
  volumeBps: number;
  listUnitPriceMinor: number | null;
  locale: string;
  currency?: string;
}) {
  const t = useTranslations('cart.volume');
  if (volumeBps <= 0 || listUnitPriceMinor === null) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-caption">
      <span className="text-muted-foreground line-through">
        {formatMoney(listUnitPriceMinor, currency, locale)}
      </span>
      <span className="font-semibold text-success">
        {t('lineNote', { percent: bpsToPercent(volumeBps) })}
      </span>
    </span>
  );
}

/** C5 (VP9): "Add 2 more to save 10% on this item", under the first line of the product. */
export function VolumeNudge({ nudge }: { nudge: VolumeNudgeView }) {
  const t = useTranslations('cart.volume');
  return (
    <p className="flex items-start gap-2 rounded-control border border-border bg-muted/40 px-3 py-2 text-caption font-medium text-foreground">
      <Layers className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>
        {nudge.currentBps > 0
          ? t('nudgeMore', { count: nudge.missingQty, percent: bpsToPercent(nudge.nextBps) })
          : t('nudge', { count: nudge.missingQty, percent: bpsToPercent(nudge.nextBps) })}
      </span>
    </p>
  );
}
