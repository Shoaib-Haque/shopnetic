'use client';

import { useTranslations } from 'next-intl';
import { Clock } from 'lucide-react';

/** plan/55 FR-D3: the order waits for the payment check. Says how long, never why. */
export function OrderCheckNotice() {
  const t = useTranslations('orders.check');
  return (
    <div
      className="flex items-start gap-3 rounded-card bg-muted p-4 text-body-sm text-foreground"
      data-testid="order-check-notice"
    >
      <Clock className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div className="space-y-1">
        <p className="font-semibold">{t('title')}</p>
        <p>{t('body')}</p>
      </div>
    </div>
  );
}
