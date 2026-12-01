'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { z } from 'zod';
import { Coins } from 'lucide-react';
import {
  formatMoney,
  pointsEntriesResponseSchema,
  pointsSummaryViewSchema,
  type PointsEntryView,
  type PointsSummaryView,
} from '@shopnetic/contracts';
import { Button, Skeleton } from '@shopnetic/ui';
import { useSession } from '@/features/auth/session-store';
import { CheckinCard } from './checkin-card';

const summaryEnvelope = z.object({ data: pointsSummaryViewSchema });

type LoadError = 'offline' | 'failed';

const offlineNow = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * plan/34 LP7: the buyer's points — balance with its dollar value and the history (earned,
 * spent, given back, taken back, adjusted), newest first, with order links.
 */
export function PointsView({ locale }: { locale: string }) {
  const t = useTranslations('common.points');
  const router = useRouter();
  const session = useSession();
  const [summary, setSummary] = useState<PointsSummaryView | null>(null);
  const [entries, setEntries] = useState<PointsEntryView[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const [moreError, setMoreError] = useState<LoadError | null>(null);
  const moreBusy = useRef(false);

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
        fetch('/api/points', { cache: 'no-store' }),
        fetch('/api/points/entries?limit=20', { cache: 'no-store' }),
      ]);
      if (s.status === 401 || e.status === 401) {
        router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/points`)}`);
        return;
      }
      const sp = summaryEnvelope.safeParse(await s.json().catch(() => null));
      const ep = pointsEntriesResponseSchema.safeParse(await e.json().catch(() => null));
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
  }, [locale, router]);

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
      const res = await fetch(`/api/points/entries?limit=20&cursor=${nextCursor}`, {
        cache: 'no-store',
      });
      const parsed = pointsEntriesResponseSchema.safeParse(await res.json().catch(() => null));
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
      router.replace(`/${locale}/login?next=${encodeURIComponent(`/${locale}/account/points`)}`);
      return;
    }
    if (session.status === 'user') void load();
  }, [session.status, locale, router, load]);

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

  return (
    <div className="space-y-6">
      <section className="rounded-card border border-border bg-surface p-5 shadow-1">
        <div className="flex items-center gap-3">
          <Coins className="h-8 w-8 text-primary" aria-hidden="true" />
          <div>
            <p className="text-2xl font-bold tabular-nums" data-testid="points-balance">
              {t('balance', { points: summary.balance })}
            </p>
            <p className="text-sm text-muted-foreground">
              {t('worth', { value: money(summary.valueMinor) })}
            </p>
          </div>
        </div>
        {summary.expiring ? (
          <p className="mt-3 text-sm font-medium text-warning" data-testid="points-expiring">
            {t('expiringSoon', {
              points: summary.expiring.points,
              date: date(summary.expiring.expiresAt),
            })}
          </p>
        ) : null}
        <ul className="mt-4 space-y-1 text-sm text-muted-foreground">
          <li>{t('howEarn')}</li>
          <li>{t('howSpend', { min: summary.minBalance })}</li>
          <li>{t('howExpire')}</li>
        </ul>
      </section>

      {summary.checkin ? (
        <CheckinCard state={summary.checkin} onCheckedIn={() => void load()} />
      ) : null}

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
                  {e.kind === 'adjust' && e.reason ? (
                    <p className="text-caption text-muted-foreground">{e.reason}</p>
                  ) : null}
                  {e.expiresAt && e.remaining ? (
                    <p className="text-caption text-muted-foreground">
                      {t('expires', { points: e.remaining, date: date(e.expiresAt) })}
                    </p>
                  ) : null}
                </div>
                <span
                  className={`shrink-0 font-semibold tabular-nums ${
                    e.points > 0 ? 'text-success' : 'text-foreground'
                  }`}
                >
                  {e.points > 0 ? '+' : '−'}
                  {t('pointsShort', { points: Math.abs(e.points) })}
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
