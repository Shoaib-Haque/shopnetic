'use client';

import { useTranslations } from 'next-intl';
import { AlertCircle, ArrowDown } from 'lucide-react';
import type { CartItemAlert } from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';

interface CartAlertBannerProps {
  alerts: CartItemAlert[];
  onReview: () => void;
  onAcknowledgeInfoOnly?: () => Promise<void>;
  isAcknowledging?: boolean;
}

export function CartAlertBanner({
  alerts,
  onReview,
  onAcknowledgeInfoOnly,
  isAcknowledging,
}: CartAlertBannerProps) {
  const t = useTranslations('cart.alerts');

  if (!alerts || alerts.length === 0) {
    return null;
  }

  const hasActionOrBlocking = alerts.some(
    (a) => a.severity === 'action_required' || a.severity === 'blocking',
  );
  const infoOnlyAlerts = alerts.filter((a) => a.severity === 'info');

  return (
    <div
      role="alert"
      className="mb-6 flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-foreground sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div>
          <p className="font-semibold text-foreground">{t('bannerHeading')}</p>
          <p className="text-xs text-muted-foreground">
            {hasActionOrBlocking ? t('resolveAlertsWarning') : t('acknowledgeInfo')}
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button variant="outline" size="sm" onClick={onReview} className="gap-1.5">
          <ArrowDown className="h-4 w-4" />
          {t('reviewButton')}
        </Button>
        {!hasActionOrBlocking && infoOnlyAlerts.length > 0 && onAcknowledgeInfoOnly ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={onAcknowledgeInfoOnly}
            disabled={isAcknowledging}
          >
            {t('acknowledgeInfo')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
