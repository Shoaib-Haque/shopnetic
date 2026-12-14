'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { Wallet } from 'lucide-react';
import {
  buyerWalletViewSchema,
  formatMoney,
  walletEntriesResponseSchema,
  type BuyerWalletView,
  type WalletEntryView,
} from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { CashoutForm } from './cashout-form';

const summaryEnvelope = z.object({ data: buyerWalletViewSchema });

type LoadError = 'offline' | 'failed';

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * plan/47 RT4 (RT-T20): the buyer's Shopnetic wallet: balance, entries with links to orders and
 * returns, and "Cash out" with the status of the latest request.
 */
export function WalletView({ locale }: { locale: string }) {
  const t = useTranslations('common.wallet');
  const router = useRouter();
  const session = useSession();
  const [summary, setSummary] = useState<BuyerWalletView | null>(null);
  const [entries, setEntries] = useState<WalletEntryView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const [moreError, setMoreError] = useState<LoadError | null>(null);
  const moreBusy = useRef(false);
  const self = `/${locale}/account/wallet`;

  const load = useCallback(async () => {
    if (offlineNow()) {
      setError('offline');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [s, e] = await Promise.all([
        fetch('/api/wallet', { cache: 'no-store' }),
        fetch('/api/wallet/entries?limit=20', { cache: 'no-store' }),
      ]);
      if (s.status === 401 || e.status === 401) {
        router.replace(`/${locale}/login?next=${encodeURIComponent(self)}`);
        return;
      }
      const sp = summaryEnvelope.safeParse(await s.json().catch(() => null));
      const ep = walletEntriesResponseSchema.safeParse(await e.json().catch(() => null));
      if (!s.ok || !e.ok || !sp.success || !ep.success) {
        setError('failed');
        return;
      }
      setSummary(sp.data.data);
      setEntries(ep.data.data);
      setNextCursor(ep.data.meta.nextCursor);
    } catch {
      setError(offlineNow() ? 'offline' : 'failed');
    } finally {
      setLoading(false);
    }
  }, [locale, router, self]);

  const loadMore = async () => {
    if (!nextCursor || moreBusy.current) return;
    if (offlineNow()) {
      setMoreError('offline');
      return;
    }
    moreBusy.current = true;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const res = await fetch(`/api/wallet/entries?limit=20&cursor=${nextCursor}`, {
        cache: 'no-store',
      });
      const parsed = walletEntriesResponseSchema.safeParse(await res.json().catch(() => null));
      if (!res.ok || !parsed.success) {
        setMoreError('failed');
        return;
      }
      setEntries((cur) => [...cur, ...parsed.data.data]);
      setNextCursor(parsed.data.meta.nextCursor);
    } catch {
      setMoreError(offlineNow() ? 'offline' : 'failed');
    } finally {
      moreBusy.current = false;
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    if (session.status === 'anon') {
      router.replace(`/${locale}/login?next=${encodeURIComponent(self)}`);
      return;
    }
    if (session.status === 'user') void load();
  }, [session.status, locale, router, load, self]);

  const money = (minor: number) => formatMoney(minor, 'USD', locale);
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso));

  if (loading || session.status === 'loading') {
    return (
      <div className="space-y-4" role="status" aria-label={t('loading')}>
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div
        role="alert"
        className="space-y-3 rounded-card border border-destructive/20 bg-destructive/5 p-6 text-center"
      >
        <p className="text-sm text-destructive">
          {t(error === 'offline' ? 'errors.offline' : 'errors.load')}
        </p>
        <Button variant="outline" className="min-h-11" onClick={() => void load()}>
          {t('retry')}
        </Button>
      </div>
    );
  }

  const cashout = summary.cashout;
  const open = cashout?.status === 'requested';

  return (
    <div className="space-y-6">
      <section className="rounded-card border border-border bg-surface p-5 shadow-1">
        <div className="flex items-center gap-3">
          <Wallet className="h-8 w-8 text-primary" aria-hidden="true" />
          <div>
            <p className="text-2xl font-bold tabular-nums" data-testid="wallet-balance">
              {money(summary.balanceMinor)}
            </p>
            <p className="text-sm text-muted-foreground">{t('balanceLabel')}</p>
          </div>
        </div>
        <ul className="mt-4 space-y-1 text-sm text-muted-foreground">
          <li>{t('howFill')}</li>
          <li>{t('howSpend')}</li>
          <li>{t('howKeep')}</li>
        </ul>
      </section>

      <section
        className="space-y-3 rounded-card border border-border p-5"
        aria-labelledby="cashout"
      >
        <h2 id="cashout" className="text-lg font-semibold">
          {t('cashout.title')}
        </h2>
        {cashout ? (
          <p
            className={`text-sm ${
              cashout.status === 'cancelled' ? 'text-warning' : 'text-muted-foreground'
            }`}
            data-testid="cashout-status"
          >
            {cashout.status === 'requested'
              ? t('cashout.statusRequested', {
                  amount: money(cashout.amountMinor),
                  date: date(cashout.createdAt),
                })
              : cashout.status === 'paid'
                ? t('cashout.statusPaid', {
                    amount: money(cashout.amountMinor),
                    date: date(cashout.paidAt ?? cashout.updatedAt),
                  })
                : t('cashout.statusCancelled', {
                    amount: money(cashout.amountMinor),
                    reason: cashout.cancelReason ?? '',
                  })}
          </p>
        ) : null}
        {open ? null : (
          <CashoutForm
            balanceMinor={summary.balanceMinor}
            minMinor={summary.minCashoutMinor}
            money={money}
            onRequested={(view) => {
              setSummary(view);
              void load();
            }}
          />
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t('historyTitle')}</h2>
        {entries.length === 0 ? (
          <p className="rounded-card border border-border p-6 text-center text-sm text-muted-foreground">
            {t('empty')}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-card border border-border">
            {entries.map((e) => (
              <li key={e.id} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">{t(`kind.${e.kind}`)}</p>
                  <p className="text-caption text-muted-foreground">
                    {date(e.createdAt)}
                    {e.returnNumber ? (
                      <>
                        {' · '}
                        <Link
                          href={`/${locale}/account/returns/${encodeURIComponent(e.returnNumber)}`}
                          className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
                        >
                          {t('return', { number: e.returnNumber })}
                        </Link>
                      </>
                    ) : null}
                    {e.orderNumber ? (
                      <>
                        {' · '}
                        <Link
                          href={`/${locale}/account/orders/${encodeURIComponent(e.orderNumber)}`}
                          className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-foreground"
                        >
                          {t('order', { number: e.orderNumber })}
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
                <span
                  className={`shrink-0 font-semibold tabular-nums ${
                    e.amountMinor > 0 ? 'text-success' : 'text-foreground'
                  }`}
                >
                  {e.amountMinor > 0 ? '+' : '−'}
                  {money(Math.abs(e.amountMinor))}
                </span>
              </li>
            ))}
          </ul>
        )}
        {moreError ? (
          <p role="alert" className="text-center text-sm text-destructive">
            {t(moreError === 'offline' ? 'errors.offline' : 'errors.load')}
          </p>
        ) : null}
        {nextCursor ? (
          <div className="flex justify-center">
            <Button
              variant="outline"
              className="min-h-11"
              loading={loadingMore}
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {t('loadMore')}
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
