'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerHealth, SellerHealthLevel, SellerHealthMetric } from '@shopnetic/contracts';
import { AreaChart, Button, Skeleton, Spinner, StatusBadge, type StatusTone } from '@shopnetic/ui';
import { fetchSellerHealth, healthErrorOf, type HealthLoadError } from './health-api';

export const HEALTH_LEVEL_TONE: Record<SellerHealthLevel, StatusTone> = {
  good: 'success',
  at_risk: 'warning',
  poor: 'danger',
  not_enough: 'neutral',
};

function pct(value: number | null, locale: string): string {
  if (value === null) return '—';
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value)}%`;
}

function MetricCard({ m, locale }: { m: SellerHealthMetric; locale: string }) {
  const t = useTranslations('health');
  return (
    <li
      className="flex flex-col gap-2 rounded-lg border bg-card p-4"
      data-testid={`metric-${m.key}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{t(`metrics.${m.key}.name`)}</h3>
        <StatusBadge tone={HEALTH_LEVEL_TONE[m.level]}>{t(`level.${m.level}`)}</StatusBadge>
      </div>
      <p className="text-2xl font-bold tabular-nums text-foreground">{pct(m.ratePct, locale)}</p>
      <p className="text-xs text-muted-foreground">
        {t(`metrics.${m.key}.counts`, { num: m.num, den: m.den })}
      </p>
      <p className="text-xs text-muted-foreground">
        {t(m.kind === 'max' ? 'limitMax' : 'limitMin', {
          limit: pct(m.limitPct, locale),
          days: m.windowDays,
        })}
      </p>
      <p className="text-xs text-foreground/80">{t(`metrics.${m.key}.what`)}</p>
    </li>
  );
}

/** plan/53 SD0: seller "Account health" page (SD-D1, SD-D5, SD-P1, SD-P2). */
export function HealthView({
  locale,
  initial,
  standing,
  autoLoad = false,
}: {
  locale: string;
  initial: SellerHealth | null;
  /** plan/53 SD1: the ladder banner and appeal, shown under the title. */
  standing?: ReactNode;
  /** True when the server render had a missing/expired access cookie; fetches via the BFF so it refreshes. */
  autoLoad?: boolean;
}) {
  const t = useTranslations('health');
  const shouldAutoLoad = autoLoad && !initial;
  const [data, setData] = useState<SellerHealth | null>(initial);
  const [error, setError] = useState<HealthLoadError | null>(
    initial || shouldAutoLoad ? null : 'server',
  );
  const [loading, setLoading] = useState(shouldAutoLoad);
  const busy = useRef(false);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      setData(await fetchSellerHealth());
      setError(null);
    } catch (err) {
      setError(healthErrorOf(err));
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (shouldAutoLoad) void reload();
  }, [shouldAutoLoad, reload]);

  const header = (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('title')}</h1>
      <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
    </div>
  );

  if (!data && loading && !error) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        {standing}
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex flex-col gap-6">
        {header}
        {standing}
        <div role="alert" className="rounded-lg border bg-card p-6 text-sm">
          <p className="text-foreground">
            {error === 'offline' ? t('errors.offline') : t('errors.server')}
          </p>
          <Button className="mt-3" variant="outline" onClick={reload} disabled={loading}>
            {loading ? <Spinner className="mr-2 h-4 w-4" /> : null}
            {t('retry')}
          </Button>
        </div>
      </div>
    );
  }

  const chartData = data.history.map((d) => ({
    day: d.day,
    odr: d.odr ?? 0,
    lsr: d.lsr ?? 0,
    cr: d.cr ?? 0,
  }));
  const fmt = (v: number) => pct(v, locale);

  return (
    <div className="flex flex-col gap-6">
      {header}
      {standing}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error === 'offline' ? t('errors.offline') : t('errors.server')}
        </p>
      ) : null}

      <section
        className="flex flex-col gap-2 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
        aria-labelledby="health-overall"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <h2 id="health-overall" className="text-base font-semibold text-foreground">
              {t('overall')}
            </h2>
            <StatusBadge tone={HEALTH_LEVEL_TONE[data.level]}>
              {t(`level.${data.level}`)}
            </StatusBadge>
          </div>
          <p className="text-sm text-muted-foreground">{t(`overallHint.${data.level}`)}</p>
          <p className="text-xs text-muted-foreground">
            {data.asOf ? t('asOf', { date: new Date(`${data.asOf}T00:00:00Z`) }) : t('firstRun')}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
          {loading ? <Spinner className="mr-2 h-4 w-4" /> : null}
          {t('refresh')}
        </Button>
      </section>

      <section aria-labelledby="health-metrics" className="flex flex-col gap-3">
        <h2 id="health-metrics" className="text-base font-semibold text-foreground">
          {t('metricsTitle')}
        </h2>
        <p className="text-xs text-muted-foreground">{t('minOrders', { count: data.minOrders })}</p>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {data.metrics.map((m) => (
            <MetricCard key={m.key} m={m} locale={locale} />
          ))}
        </ul>
      </section>

      <section aria-labelledby="health-info" className="flex flex-col gap-3">
        <h2 id="health-info" className="text-base font-semibold text-foreground">
          {t('infoTitle')}
        </h2>
        <p className="text-xs text-muted-foreground">{t('infoHint')}</p>
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{t('returnRate')}</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground">
              {pct(data.returnRate.ratePct, locale)}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {t('returnCounts', { num: data.returnRate.num, den: data.returnRate.den })}
            </dd>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{t('rating')}</dt>
            <dd className="text-lg font-semibold tabular-nums text-foreground">
              {data.rating.count > 0
                ? new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
                    data.rating.avg,
                  )
                : '—'}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {t('ratingCount', { count: data.rating.count })}
            </dd>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <dt className="text-xs text-muted-foreground">{t('replyTime')}</dt>
            <dd className="text-lg font-semibold text-foreground">
              {t(`reply.${data.replyBucket ?? 'none'}`)}
            </dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="health-chart"
        className="flex flex-col gap-3 rounded-lg border bg-card p-4"
      >
        <h2 id="health-chart" className="text-base font-semibold text-foreground">
          {t('chartTitle')}
        </h2>
        <AreaChart
          data={chartData}
          index="day"
          categories={['odr', 'lsr', 'cr']}
          colors={['destructive', 'warning', 'primary']}
          seriesLabels={{
            odr: t('metrics.odr.name'),
            lsr: t('metrics.lsr.name'),
            cr: t('metrics.cr.name'),
          }}
          valueFormatter={fmt}
          emptyLabel={t('chartEmpty')}
          ariaLabel={t('chartTitle')}
        />
      </section>
    </div>
  );
}
