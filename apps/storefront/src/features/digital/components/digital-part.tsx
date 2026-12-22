'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { SubOrderView } from '@shopnetic/contracts';
import { DigitalItems } from './digital-items';

/** What the order page says about a digital part's state (plan/51 DG3). */
export function digitalPartState(sub: SubOrderView): 'waiting' | 'ready' | 'cancelled' {
  if (sub.status === 'cancelled') return 'cancelled';
  return sub.status === 'delivered' ? 'ready' : 'waiting';
}

/**
 * plan/51 DG3: a digital part on the order page. Paid right after placement, so it is either
 * confirming the payment, ready (downloads and keys), or cancelled (payment not completed).
 */
export function DigitalPart({
  sub,
  orderNumber,
  locale,
}: {
  sub: SubOrderView;
  orderNumber: string;
  locale: string;
}) {
  const t = useTranslations('common.digital');
  const state = digitalPartState(sub);
  if (state === 'cancelled') {
    return (
      <p className="text-caption text-muted-foreground" data-testid="digital-part-cancelled">
        {sub.cancelReason === 'capture_failed' ? t('part.failed') : t('part.cancelled')}
      </p>
    );
  }
  if (state === 'waiting') {
    return (
      <p className="text-caption text-muted-foreground" data-testid="digital-part-waiting">
        {t('part.confirming')}
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <DigitalItems locale={locale} orderNumber={orderNumber} />
      <Link
        href={`/${locale}/account/downloads`}
        className="inline-flex min-h-11 items-center text-caption font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {t('part.openDownloads')}
      </Link>
    </div>
  );
}
