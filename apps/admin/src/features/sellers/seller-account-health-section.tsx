'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { AdminSellerHealthDetail, SellerHealthLevel } from '@shopnetic/contracts';
import { AreaChart, Button, Skeleton, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { getSellerAccountHealth } from './api';

const TONE: Record<SellerHealthLevel, StatusTone> = {
  good: 'success',
  at_risk: 'warning',
  poor: 'danger',
  not_enough: 'neutral',
};

type LoadError = 'offline' | 'forbidden' | 'failed';

function pct(value: number | null, locale: string): string {
  if (value === null) return '—';
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)}%`;
}

/** plan/53 SD0: "Account health" card in the admin seller window (read-only in SD0). */
export function SellerAccountHealthSection({
  sellerId,
  locale,
  basePath = 'x7f2k9t3m1qp',
}: {
  sellerId: string;
  locale: string;
  basePath?: string;
}) {
  const t = useTranslations('sellers.accountHealth');
  const th = useTranslations('sellers.healthPage');
  const [data, setData] = useState<AdminSellerHealthDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const h = await getSellerAccountHealth(sellerId);
      if (mine === seq.current) setData(h);
    } catch (err) {
      if (mine !== seq.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) setError('offline');
      else if (err instanceof TypeError) setError('offline');
      else if (err instanceof AdminApiError && err.status === 403) setError('forbidden');
      else setError('failed');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [sellerId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="space-y-3 border-t pt-4" aria-labelledby="seller-account-health">
      <div className="flex items-center justify-between gap-2">
        <h3 id="seller-account-health" className="text-sm font-semibold text-foreground">
          {t('title')}
        </h3>
        {data ? (
          <StatusBadge tone={TONE[data.level]}>{t(`level.${data.level}`)}</StatusBadge>
        ) : null}
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-2 gap-2" data-testid="account-health-skeleton">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : null}

      {error ? (
        <div role="alert" className="flex items-center justify-between gap-2 text-xs">
          <span className="text-destructive">{t(`errors.${error}`)}</span>
          {error !== 'forbidden' ? (
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
              {t('retry')}
            </Button>
          ) : null}
        </div>
      ) : null}

      {data ? (
        <>
          {data.case ? (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning bg-background p-2 text-xs"
              data-testid="account-health-case"
            >
              <span className="text-foreground">
                {th('inSellerWindow.case', { step: th(`step.${data.case.status}`) })}
                {data.case.hiddenOfferCount > 0
                  ? ` · ${th('hiddenCount', { count: data.case.hiddenOfferCount })}`
                  : ''}
              </span>
              <Link
                href={`/${locale}/${basePath}/seller-health?tab=${data.case.status === 'suspended' ? 'all' : data.case.status}`}
                className="font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {th('inSellerWindow.open')}
              </Link>
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {data.asOf ? t('asOf', { date: new Date(`${data.asOf}T00:00:00Z`) }) : t('firstRun')}
          </p>
          <ul className="grid grid-cols-2 gap-2">
            {data.metrics.map((m) => (
              <li
                key={m.key}
                className="rounded-md border bg-background p-2"
                data-testid={`admin-metric-${m.key}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs text-muted-foreground">{t(`metric.${m.key}`)}</span>
                  <StatusBadge tone={TONE[m.level]}>{t(`level.${m.level}`)}</StatusBadge>
                </div>
                <p className="text-sm font-semibold tabular-nums text-foreground">
                  {pct(m.ratePct, locale)}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {t('counts', {
                    num: m.num,
                    den: m.den,
                    limit: pct(m.limitPct, locale),
                    days: m.windowDays,
                    kind: m.kind,
                  })}
                </p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {t('returnRate', {
              rate: pct(data.returnRate.ratePct, locale),
              num: data.returnRate.num,
              den: data.returnRate.den,
            })}
          </p>
          {data.history.length > 1 ? (
            <AreaChart
              data={data.history.map((d) => ({
                day: d.day,
                odr: d.odr ?? 0,
                lsr: d.lsr ?? 0,
                cr: d.cr ?? 0,
              }))}
              index="day"
              categories={['odr', 'lsr', 'cr']}
              colors={['destructive', 'warning', 'primary']}
              seriesLabels={{ odr: t('metric.odr'), lsr: t('metric.lsr'), cr: t('metric.cr') }}
              valueFormatter={(v) => pct(v, locale)}
              height={160}
              ariaLabel={t('chart')}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}
