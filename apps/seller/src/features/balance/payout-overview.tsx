'use client';

import { useTranslations } from 'next-intl';
import {
  PAYOUT_FAILURE_PLATFORM_BALANCE_LOW,
  PAYOUT_MINIMUM_MINOR,
  formatMoney,
  type PayoutIneligibleReason,
  type SellerPayoutOverview,
} from '@shopnetic/contracts';
import { Button } from '@shopnetic/ui';

function dateOf(iso: string, locale: string): string {
  // The message says "Monday" itself; the run is always on a Monday (PO-T12).
  return new Date(iso).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Balance cards and the "Next payout" box on `/balance` (plan/45 PO-T28). */
export function PayoutOverview({
  overview,
  locale,
  onOpenTerms,
}: {
  overview: SellerPayoutOverview;
  locale: string;
  /** Null for a member: only the owner accepts the terms. */
  onOpenTerms: (() => void) | null;
}) {
  const t = useTranslations('balance');
  const money = (minor: number) => formatMoney(minor, overview.currency, locale);
  const b = overview.balances;
  const showReserve = b.reserveMinor > 0 || overview.reserve !== null;
  const showOwed = b.owedMinor > 0;

  const reasonText = (r: PayoutIneligibleReason): string => {
    switch (r) {
      case 'seller_held':
        return overview.holdReason
          ? t('reasons.seller_held', { reason: overview.holdReason })
          : t('reasons.seller_held_no_reason');
      case 'bank_changed_recently':
        return t('reasons.bank_changed_recently', {
          date: overview.bankHoldUntil
            ? new Date(overview.bankHoldUntil).toLocaleString(locale)
            : '',
        });
      case 'below_minimum':
        return t('reasons.below_minimum', { amount: money(PAYOUT_MINIMUM_MINOR) });
      default:
        return t(`reasons.${r}`);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm font-medium text-muted-foreground">{t('pending')}</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{money(b.escrowMinor)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('pendingHint')}</p>
        </div>
        <div className="rounded-lg border bg-card p-4">
          <p className="text-sm font-medium text-muted-foreground">{t('available')}</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{money(b.availableMinor)}</p>
        </div>
        {showReserve ? (
          <div className="rounded-lg border bg-card p-4" data-testid="balance-reserve-card">
            <p className="text-sm font-medium text-muted-foreground">{t('reserve')}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums">{money(b.reserveMinor)}</p>
            {overview.reserve ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('reserveHint', {
                  percent: overview.reserve.percent,
                  days: overview.reserve.days,
                })}
              </p>
            ) : null}
            {overview.nextReserveReleaseAt ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('reserveNextRelease', {
                  date: new Date(overview.nextReserveReleaseAt).toLocaleString(locale),
                })}
              </p>
            ) : null}
          </div>
        ) : null}
        {showOwed ? (
          <div className="rounded-lg border bg-card p-4" data-testid="balance-owed-card">
            <p className="text-sm font-medium text-muted-foreground">{t('owed')}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums text-destructive">
              {money(b.owedMinor)}
            </p>
            {overview.owedSince ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('owedHint', {
                  date: new Date(overview.owedSince).toLocaleDateString(locale),
                })}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      <section
        aria-labelledby="next-payout-title"
        className="space-y-2 rounded-lg border bg-card p-4 text-sm"
        data-testid="next-payout"
      >
        <h2 id="next-payout-title" className="font-semibold">
          {t('next.title')}
        </h2>
        {overview.eligible ? (
          <p>
            {t('next.eligible', {
              date: dateOf(overview.nextRunAt, locale),
              amount: money(b.payableMinor),
            })}
          </p>
        ) : (
          <>
            <p>{t('next.notEligible', { date: dateOf(overview.nextRunAt, locale) })}</p>
            <ul className="list-disc space-y-1 pl-5">
              {overview.reasons.map((r) => (
                <li key={r} className="break-words">
                  {reasonText(r)}
                  {r === 'terms_not_accepted' && onOpenTerms ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="ml-2 mt-1"
                      onClick={onOpenTerms}
                    >
                      {t('terms.bannerCta')}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
        {overview.openMinor > 0 ? (
          <p className="text-muted-foreground">
            {t('next.openAmount', { amount: money(overview.openMinor) })}
          </p>
        ) : null}
        {overview.lastFailureCode ? (
          <p className="text-muted-foreground">
            {overview.lastFailureCode === PAYOUT_FAILURE_PLATFORM_BALANCE_LOW
              ? t('next.failurePlatform')
              : t('next.failureOther', { code: overview.lastFailureCode })}
          </p>
        ) : null}
      </section>
    </div>
  );
}
