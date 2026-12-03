'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  formatLedgerSigned,
  formatMoney,
  sellerBalanceEntriesResponseSchema,
  sellerBalanceSummarySchema,
  type SellerBalanceBucket,
  type SellerBalanceEntry,
  type SellerBalanceSummary,
  type SellerStripePayouts,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge } from '@shopnetic/ui';
import { StripePayoutsCard } from './stripe-payouts-card';

const BUCKETS: readonly SellerBalanceBucket[] = ['all', 'escrow', 'available'];

export function BalanceView({
  locale,
  initialPayouts = null,
  sellerCountry,
}: {
  locale: string;
  initialPayouts?: SellerStripePayouts | null;
  sellerCountry?: string;
}) {
  const t = useTranslations('balance');
  const [bucket, setBucket] = useState<SellerBalanceBucket>('all');
  const [summary, setSummary] = useState<SellerBalanceSummary | null>(null);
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

      const [sumRes, entRes] = await Promise.all([
        isMore ? Promise.resolve(null) : fetch('/api/seller/balance', { cache: 'no-store' }),
        fetch(`/api/seller/balance/entries?${qs.toString()}`, { cache: 'no-store' }),
      ]);
      if (no !== requestNo.current) return;

      if ((sumRes && !sumRes.ok) || !entRes.ok) {
        if (isMore) setLoadMoreError('failed');
        else setError('failed');
        return;
      }

      if (sumRes) {
        const sumBody = (await sumRes.json()) as { data?: unknown };
        const parsedSum = sellerBalanceSummarySchema.safeParse(sumBody.data);
        if (!parsedSum.success) {
          setError('failed');
          return;
        }
        setSummary(parsedSum.data);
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

  useEffect(() => {
    void load(bucket);
  }, [bucket, load]);

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </div>

      <StripePayoutsCard
        locale={locale}
        initialPayouts={initialPayouts}
        {...(sellerCountry ? { country: sellerCountry } : {})}
      />

      {summary ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm font-medium text-muted-foreground">{t('pending')}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums">
              {formatMoney(summary.pendingMinor, summary.currency, locale)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{t('pendingHint')}</p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm font-medium text-muted-foreground">{t('available')}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums">
              {formatMoney(summary.availableMinor, summary.currency, locale)}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm font-medium text-muted-foreground">{t('total')}</p>
            <p className="mt-2 text-2xl font-bold tabular-nums">
              {formatMoney(summary.totalMinor, summary.currency, locale)}
            </p>
          </div>
        </div>
      ) : loading ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('title')}>
        {BUCKETS.map((b) => (
          <button
            key={b}
            type="button"
            role="tab"
            aria-selected={bucket === b}
            onClick={() => setBucket(b)}
            className={`min-h-11 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring ${
              bucket === b
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {t(`buckets.${b}`)}
          </button>
        ))}
      </div>

      {loading ? (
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
                    <span className="font-medium">{t(`types.${e.journalType}`)}</span>
                    <StatusBadge tone={e.bucket === 'available' ? 'success' : 'neutral'}>
                      {t(`buckets.${e.bucket}`)}
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {e.orderNumber ? (
                      <Link
                        href={`/${locale}/orders/${e.refId}`}
                        className="underline underline-offset-2 hover:text-foreground"
                      >
                        {t('order', { number: e.orderNumber })}
                      </Link>
                    ) : (
                      e.refId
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
    </div>
  );
}
