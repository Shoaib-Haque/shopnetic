'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  formatLedgerSigned,
  formatMoney,
  sellerBalanceEntriesResponseSchema,
  type SellerBalanceBucket,
  type SellerBalanceEntry,
  type SellerPayoutOverview,
  type SellerStripePayouts,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge } from '@shopnetic/ui';
import { useCanOpenArea, useSellerCan } from '@/features/common/access/seller-access-provider';
import { getPayoutOverview, payoutErrorOf, type PayoutLoadError } from './payout-api';
import { PayoutList } from './payout-list';
import { PayoutOverview } from './payout-overview';
import { PayoutTermsDialog } from './payout-terms-dialog';
import { StatementList } from './statement-list';
import { StripePayoutsCard } from './stripe-payouts-card';

type BalanceTab = SellerBalanceBucket | 'payouts' | 'statements';
const TABS: readonly BalanceTab[] = ['all', 'escrow', 'available', 'payouts', 'statements'];

export function BalanceView({
  locale,
  initialPayouts = null,
  sellerCountry,
  openTerms = false,
}: {
  locale: string;
  initialPayouts?: SellerStripePayouts | null;
  sellerCountry?: string;
  /** Opens the terms dialog on arrival (dashboard banner link). */
  openTerms?: boolean;
}) {
  const t = useTranslations('balance');
  const canOpenArea = useCanOpenArea();
  // plan/53 SD-T46: Stripe and the payout terms are the owner's.
  const isOwner = useSellerCan()('owner');
  const [tab, setTab] = useState<BalanceTab>('all');
  const bucket: SellerBalanceBucket = tab === 'payouts' || tab === 'statements' ? 'all' : tab;
  const [overview, setOverview] = useState<SellerPayoutOverview | null>(null);
  const [overviewError, setOverviewError] = useState<PayoutLoadError | null>(null);
  const [termsOpen, setTermsOpen] = useState(openTerms);
  const [entries, setEntries] = useState<SellerBalanceEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<'offline' | 'failed' | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<'offline' | 'failed' | null>(null);
  const requestNo = useRef(0);

  const load = useCallback(async (nextBucket: SellerBalanceBucket, cursor?: string) => {
    const isMore = cursor !== undefined;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (isMore) {
        setLoadMoreError('offline');
      } else {
        setError('offline');
        setLoading(false);
      }
      return;
    }
    const no = ++requestNo.current;
    if (isMore) {
      setLoadingMore(true);
      setLoadMoreError(null);
    } else {
      setLoading(true);
      setError(null);
      setLoadMoreError(null);
    }

    try {
      const qs = new URLSearchParams({ bucket: nextBucket });
      if (cursor) qs.set('cursor', cursor);

      const entRes = await fetch(`/api/seller/balance/entries?${qs.toString()}`, {
        cache: 'no-store',
      });
      if (no !== requestNo.current) return;

      if (!entRes.ok) {
        if (isMore) setLoadMoreError('failed');
        else setError('failed');
        return;
      }

      const parsedEnt = sellerBalanceEntriesResponseSchema.safeParse(await entRes.json());
      if (!parsedEnt.success) {
        if (isMore) setLoadMoreError('failed');
        else setError('failed');
        return;
      }
      setNextCursor(parsedEnt.data.meta.nextCursor);
      setEntries((prev) => (isMore ? [...prev, ...parsedEnt.data.data] : parsedEnt.data.data));
    } catch {
      if (no !== requestNo.current) return;
      const kind = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'failed';
      if (isMore) setLoadMoreError(kind);
      else setError(kind);
    } finally {
      if (no === requestNo.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  const loadOverview = useCallback(async () => {
    setOverviewError(null);
    try {
      setOverview(await getPayoutOverview());
    } catch (err: unknown) {
      setOverviewError(payoutErrorOf(err));
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (tab !== 'payouts' && tab !== 'statements') void load(bucket);
  }, [tab, bucket, load]);

  const termsPending = isOwner && overview?.terms ? !overview.terms.accepted : false;

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      {isOwner ? (
        <StripePayoutsCard
          locale={locale}
          initialPayouts={initialPayouts}
          {...(sellerCountry ? { country: sellerCountry } : {})}
        />
      ) : null}

      {termsPending ? (
        <div
          role="status"
          data-testid="payout-terms-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-200"
        >
          <p className="text-sm font-medium">{t('terms.bannerBody')}</p>
          <Button type="button" size="sm" variant="outline" onClick={() => setTermsOpen(true)}>
            {t('terms.bannerCta')}
          </Button>
        </div>
      ) : null}

      {overview ? (
        <PayoutOverview
          overview={overview}
          locale={locale}
          onOpenTerms={isOwner ? () => setTermsOpen(true) : null}
        />
      ) : overviewError ? (
        <div className="space-y-3 rounded-lg border p-6 text-center text-sm text-muted-foreground">
          <p>{t(overviewError === 'offline' ? 'offline' : 'loadError')}</p>
          <Button type="button" variant="outline" onClick={() => void loadOverview()}>
            {t('retry')}
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      )}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
        {TABS.map((b) => (
          <button
            key={b}
            type="button"
            role="tab"
            aria-selected={tab === b}
            onClick={() => setTab(b)}
            className={`min-h-11 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              tab === b
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {t(`buckets.${b}`)}
          </button>
        ))}
      </div>

      {tab === 'payouts' ? (
        <PayoutList locale={locale} />
      ) : tab === 'statements' ? (
        <StatementList locale={locale} />
      ) : loading ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : error ? (
        <div className="space-y-3 rounded-lg border p-6 text-center text-sm text-muted-foreground">
          <p>{t(error === 'offline' ? 'offline' : 'loadError')}</p>
          <Button type="button" variant="outline" onClick={() => void load(bucket)}>
            {t('retry')}
          </Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
          {t('empty')}
        </p>
      ) : (
        <div className="space-y-3">
          <ul className="divide-y rounded-lg border bg-card">
            {entries.map((e) => (
              <li
                key={e.id}
                className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">
                      {e.returnInfo
                        ? t(
                            e.journalType === 'commission_reversal'
                              ? 'returnRefund.commissionBack'
                              : 'returnRefund.refund',
                            { number: e.returnInfo.returnNumber },
                          )
                        : t(`types.${e.journalType}`)}
                    </span>
                    <StatusBadge tone={e.bucket === 'available' ? 'success' : 'neutral'}>
                      {t(`buckets.${e.bucket}`)}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {e.returnInfo &&
                    e.journalType === 'refund' &&
                    e.returnInfo.sellerPickupFeeMinor > 0 ? (
                      <>
                        {t('returnRefund.pickupFee', {
                          amount: formatMoney(
                            e.returnInfo.sellerPickupFeeMinor,
                            e.currency,
                            locale,
                          ),
                        })}
                        {' · '}
                      </>
                    ) : null}
                    {e.returnInfo &&
                    e.journalType === 'commission_reversal' &&
                    e.returnInfo.adminFeeMinor > 0 ? (
                      <>
                        {t('returnRefund.adminFee', {
                          amount: formatMoney(e.returnInfo.adminFeeMinor, e.currency, locale),
                        })}
                        {' · '}
                      </>
                    ) : null}
                    {e.returnInfo && canOpenArea('returns') ? (
                      <Link
                        href={`/${locale}/returns`}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {e.orderNumber
                          ? t('order', { number: e.orderNumber })
                          : e.returnInfo.returnNumber}
                      </Link>
                    ) : e.orderNumber && !e.returnInfo && canOpenArea('orders') ? (
                      <Link
                        href={`/${locale}/orders/${e.refId}`}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {t('order', { number: e.orderNumber })}
                      </Link>
                    ) : e.orderNumber ? (
                      t('order', { number: e.orderNumber })
                    ) : (
                      (e.returnInfo?.returnNumber ?? e.refId)
                    )}
                    {' · '}
                    {new Date(e.createdAt).toLocaleString(locale)}
                  </p>
                </div>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    e.netMinor >= 0 ? 'text-foreground' : 'text-destructive'
                  }`}
                >
                  {formatLedgerSigned(e.netMinor, e.currency, locale)}
                </span>
              </li>
            ))}
          </ul>
          {nextCursor ? (
            <div className="space-y-2 text-center">
              {loadMoreError ? (
                <p className="text-xs text-destructive">
                  {t(loadMoreError === 'offline' ? 'offline' : 'loadError')}
                </p>
              ) : null}
              <Button
                type="button"
                variant="outline"
                loading={loadingMore}
                disabled={loadingMore}
                onClick={() => void load(bucket, nextCursor)}
              >
                {loadMoreError ? t('retry') : t('loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {isOwner ? (
        <PayoutTermsDialog
          open={termsOpen}
          locale={locale}
          onClose={() => setTermsOpen(false)}
          onAccepted={() => void loadOverview()}
        />
      ) : null}
    </div>
  );
}
