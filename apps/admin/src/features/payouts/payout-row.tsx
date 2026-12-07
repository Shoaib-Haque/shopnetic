'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy, ExternalLink } from 'lucide-react';
import {
  PAYOUT_FAILURE_PLATFORM_BALANCE_LOW,
  formatMoney,
  type SellerPayoutStatusDto,
  type SellerPayoutView,
} from '@shopnetic/contracts';
import { StatusBadge, type StatusTone } from '@shopnetic/ui';

export const PAYOUT_STATUS_TONE: Record<SellerPayoutStatusDto, StatusTone> = {
  pending: 'warning',
  sent: 'success',
  failed: 'danger',
  reversed: 'neutral',
};

/** One payout: amount, seller, status, Stripe transfer id (copyable) or bank reference. */
export function PayoutRow({
  payout,
  locale,
  showSeller = true,
}: {
  payout: SellerPayoutView;
  locale: string;
  showSeller?: boolean;
}) {
  const t = useTranslations('payouts');
  const [copied, setCopied] = useState(false);

  const copy = (text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  const failure = payout.failureCode
    ? payout.failureCode === PAYOUT_FAILURE_PLATFORM_BALANCE_LOW
      ? t('failure.platform_balance_low')
      : t('failure.other', { code: payout.failureCode })
    : null;

  return (
    <div
      data-testid={`payout-row-${payout.id}`}
      className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border p-3 text-sm"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tabular-nums">
            {formatMoney(payout.amountMinor, payout.currency, locale)}
          </span>
          <StatusBadge tone={PAYOUT_STATUS_TONE[payout.status]}>
            {t(`status.${payout.status}`)}
          </StatusBadge>
          <span className="text-xs text-muted-foreground">{t(`method.${payout.method}`)}</span>
        </div>
        {showSeller ? <p className="truncate font-medium">{payout.sellerName}</p> : null}
        <p className="text-xs text-muted-foreground">
          {new Date(payout.createdAt).toLocaleString(locale)}
          {' · '}
          {payout.runWeek ? t('row.week', { week: payout.runWeek }) : t('row.manual')}
        </p>
        {failure ? <p className="text-xs text-destructive">{failure}</p> : null}
        {payout.reference ? (
          <p className="break-all text-xs text-muted-foreground">
            {t('row.reference')}: <span className="text-foreground">{payout.reference}</span>
            {payout.createdByName
              ? ` · ${t('row.recordedBy', { name: payout.createdByName })}`
              : null}
          </p>
        ) : null}
        {payout.note ? (
          <p className="break-words text-xs text-muted-foreground">{payout.note}</p>
        ) : null}
      </div>

      {payout.stripeTransferRef ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <code className="max-w-full break-all rounded bg-muted px-1.5 py-0.5 font-mono">
            {payout.stripeTransferRef}
          </code>
          <button
            type="button"
            onClick={() => copy(payout.stripeTransferRef ?? '')}
            className="inline-flex min-h-8 items-center gap-1 rounded px-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {copied ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <Copy className="size-3" aria-hidden />
            )}
            {copied ? t('row.copied') : t('row.copy')}
          </button>
          {payout.stripeDashboardUrl ? (
            <a
              href={payout.stripeDashboardUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-8 items-center gap-1 rounded px-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {t('row.openStripe')}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
