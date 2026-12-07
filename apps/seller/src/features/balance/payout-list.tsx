'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Copy } from 'lucide-react';
import {
  PAYOUT_FAILURE_PLATFORM_BALANCE_LOW,
  formatMoney,
  type SellerOwnPayout,
  type SellerPayoutStatusDto,
} from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { listOwnPayouts, payoutErrorOf, type PayoutLoadError } from './payout-api';

const TONE: Record<SellerPayoutStatusDto, StatusTone> = {
  pending: 'warning',
  sent: 'success',
  failed: 'warning',
  reversed: 'neutral',
};

function PayoutItem({ p, locale }: { p: SellerOwnPayout; locale: string }) {
  const t = useTranslations('balance');
  const [copied, setCopied] = useState(false);
  const copy = (text: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <li
      data-testid={`own-payout-${p.id}`}
      className="flex flex-wrap items-start justify-between gap-2 px-4 py-3 text-sm"
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tabular-nums">
            {formatMoney(p.amountMinor, p.currency, locale)}
          </span>
          <StatusBadge tone={TONE[p.status]}>{t(`payoutStatus.${p.status}`)}</StatusBadge>
          <span className="text-xs text-muted-foreground">{t(`payoutMethod.${p.method}`)}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {new Date(p.createdAt).toLocaleString(locale)}
          {' · '}
          {p.runWeek ? t('payoutList.week', { week: p.runWeek }) : t('payoutList.manual')}
        </p>
        {p.reference ? (
          <p className="break-all text-xs text-muted-foreground">
            {t('payoutList.reference', { reference: p.reference })}
          </p>
        ) : null}
        {p.status === 'failed' ? (
          <p className="text-xs text-muted-foreground">
            {p.failureCode === PAYOUT_FAILURE_PLATFORM_BALANCE_LOW || !p.failureCode
              ? t('payoutList.failedPlatform')
              : t('payoutList.failedOther', { code: p.failureCode })}
          </p>
        ) : null}
        {p.status === 'reversed' ? (
          <p className="text-xs text-muted-foreground">{t('payoutList.reversedNote')}</p>
        ) : null}
      </div>
      {p.stripeTransferRef ? (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <code className="max-w-full break-all rounded bg-muted px-1.5 py-0.5 font-mono">
            {p.stripeTransferRef}
          </code>
          <button
            type="button"
            onClick={() => copy(p.stripeTransferRef ?? '')}
            className="inline-flex min-h-8 items-center gap-1 rounded px-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {copied ? (
              <Check className="size-3" aria-hidden />
            ) : (
              <Copy className="size-3" aria-hidden />
            )}
            {copied ? t('payoutList.copied') : t('payoutList.copy')}
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** Seller's own payouts, newest first (plan/45 PO-T28 "Payouts" tab). */
export function PayoutList({ locale }: { locale: string }) {
  const t = useTranslations('balance');
  const [items, setItems] = useState<SellerOwnPayout[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<PayoutLoadError | null>(null);
  const [moreError, setMoreError] = useState<PayoutLoadError | null>(null);
  const requestNo = useRef(0);

  const load = useCallback(async (cursor?: string) => {
    const no = ++requestNo.current;
    if (cursor) {
      setLoadingMore(true);
      setMoreError(null);
    } else {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await listOwnPayouts(cursor);
      if (no !== requestNo.current) return;
      setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
      setNextCursor(res.nextCursor);
    } catch (err: unknown) {
      if (no !== requestNo.current) return;
      if (cursor) setMoreError(payoutErrorOf(err));
      else setError(payoutErrorOf(err));
    } finally {
      if (no === requestNo.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-3 rounded-lg border p-6 text-center text-sm text-muted-foreground">
        <p>{t(error === 'offline' ? 'offline' : 'loadError')}</p>
        <Button type="button" variant="outline" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </div>
    );
  }
  if (items.length === 0) {
    return (
      <p className="rounded-lg border p-8 text-center text-sm text-muted-foreground">
        {t('payoutList.empty')}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <ul className="divide-y rounded-lg border bg-card">
        {items.map((p) => (
          <PayoutItem key={p.id} p={p} locale={locale} />
        ))}
      </ul>
      {nextCursor ? (
        <div className="space-y-2 text-center">
          {moreError ? (
            <p className="text-xs text-destructive">
              {t(moreError === 'offline' ? 'offline' : 'loadError')}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            loading={loadingMore}
            disabled={loadingMore}
            onClick={() => void load(nextCursor)}
          >
            {moreError ? t('retry') : t('loadMore')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
