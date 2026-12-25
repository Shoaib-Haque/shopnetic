'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SellerTrafficReport, SellerTrafficTerms } from '@shopnetic/contracts';
import { AreaChart, Button, Skeleton } from '@shopnetic/ui';
import { formatBps, formatCount } from './format';
import { ReportTiles } from './report-tiles';
import { fetchSellerTrafficTerms, reportErrorOf, type ReportLoadError } from './reports-api';

/** Top search terms (last 30 days, SD-T26). Loads on its own, so a failure keeps the report. */
function SearchTerms({
  locale,
  fetchTerms,
}: {
  locale: string;
  fetchTerms: typeof fetchSellerTrafficTerms;
}) {
  const t = useTranslations('reports');
  const [terms, setTerms] = useState<SellerTrafficTerms['terms'] | null>(null);
  const [error, setError] = useState<ReportLoadError | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError(null);
    setTerms(null);
    try {
      const data = await fetchTerms();
      if (seq.current === mine) setTerms(data.terms);
    } catch (err: unknown) {
      if (seq.current === mine) setError(reportErrorOf(err));
    }
  }, [fetchTerms]);

  useEffect(() => {
    void load();
    return () => {
      seq.current += 1;
    };
  }, [load]);

  return (
    <section className="rounded-xl border bg-card p-4 space-y-3" data-testid="traffic-terms">
      <div>
        <h2 className="text-sm font-semibold text-foreground">{t('traffic.termsTitle')}</h2>
        <p className="text-xs text-muted-foreground">{t('traffic.termsHint')}</p>
      </div>
      {error ? (
        <div role="alert" className="space-y-2 text-sm text-muted-foreground">
          <p>{t(error === 'offline' ? 'offline' : 'traffic.termsError')}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void load()}
            data-testid="traffic-terms-retry"
          >
            {t('retry')}
          </Button>
        </div>
      ) : terms === null ? (
        <div className="space-y-2" data-testid="traffic-terms-skeleton">
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} className="h-6 w-full" />
          ))}
        </div>
      ) : terms.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('traffic.termsEmpty')}</p>
      ) : (
        <table className="w-full text-sm">
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-2 pr-4 font-medium">{t('traffic.term')}</th>
              <th className="py-2 pl-4 font-medium text-right">{t('traffic.shoppers')}</th>
              <th className="py-2 pl-4 font-medium text-right">{t('traffic.views')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {terms.map((row) => (
              <tr key={row.term} className="tabular-nums">
                <td className="break-words py-2 pr-4">{row.term}</td>
                <td className="py-2 pl-4 text-right">{formatCount(row.visitors, locale)}</td>
                <td className="py-2 pl-4 text-right">{formatCount(row.views, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** plan/53 SD3: the "Traffic" tab of seller Reports. */
export function TrafficPanel({
  report,
  locale,
  loadingMore,
  loadMoreError,
  onLoadMore,
  fetchTerms = fetchSellerTrafficTerms,
}: {
  report: SellerTrafficReport;
  locale: string;
  loadingMore: boolean;
  loadMoreError: ReportLoadError | null;
  onLoadMore: () => void;
  fetchTerms?: typeof fetchSellerTrafficTerms;
}) {
  const t = useTranslations('reports');
  const chart = useMemo(
    () =>
      report.series
        // Days that are not counted yet would look like a drop to zero.
        .filter((p) => {
          if (!report.coverage) return true;
          const tooEarly = report.meta.granularity === 'day' && p.bucket < report.coverage.from;
          return !tooEarly && p.bucket <= report.coverage.to;
        })
        .map((p) => ({ bucket: p.bucket, sessions: p.sessions, units: p.units })),
    [report],
  );

  return (
    <div className="space-y-6" data-testid="reports-traffic-panel">
      <ReportTiles tiles={report.tiles} locale={locale} />

      <div className="space-y-1 text-xs text-muted-foreground" data-testid="traffic-notes">
        <p>{t('traffic.privacyNote')}</p>
        <p>{t('traffic.sharedNote')}</p>
        <p>
          {report.coverage
            ? t('traffic.updated', { from: report.coverage.from, to: report.coverage.to })
            : t('traffic.notCountedYet')}
        </p>
      </div>

      <div className="rounded-xl border bg-card p-4 space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{t('traffic.chartTitle')}</h2>
        <AreaChart
          data={chart}
          index="bucket"
          categories={['sessions', 'units']}
          colors={['primary', 'success']}
          seriesLabels={{ sessions: t('traffic.sessions'), units: t('charts.units') }}
          valueFormatter={(v) => formatCount(v, locale)}
          ariaLabel={t('traffic.chartTitle')}
        />
      </div>

      {report.rows.length === 0 ? (
        <div
          data-testid="traffic-empty"
          className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground"
        >
          {t('traffic.empty')}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{t('tables.product')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('traffic.sessions')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('traffic.views')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('traffic.addToCart')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('traffic.unitSession')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('traffic.searchShare')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.rows.map((row) => (
                  <tr key={row.productId} className="tabular-nums" data-testid="traffic-row">
                    <td className="px-4 py-2.5 font-medium">{row.title ?? t('tables.noTitle')}</td>
                    <td className="px-4 py-2.5 text-right">{formatCount(row.sessions, locale)}</td>
                    <td className="px-4 py-2.5 text-right">{formatCount(row.views, locale)}</td>
                    <td className="px-4 py-2.5 text-right">{formatCount(row.addToCart, locale)}</td>
                    <td className="px-4 py-2.5 text-right">{formatCount(row.units, locale)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {formatBps(row.unitSessionBps, locale)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {formatBps(row.searchShareBps, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {loadMoreError ? (
            <p role="alert" className="text-center text-xs text-destructive">
              {t(loadMoreError === 'offline' ? 'offline' : 'traffic.loadError')}
            </p>
          ) : null}
          {report.nextCursor ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="outline"
                loading={loadingMore}
                disabled={loadingMore}
                onClick={onLoadMore}
                data-testid="traffic-load-more"
              >
                {loadingMore ? t('tables.loadingMore') : t('tables.loadMore')}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <SearchTerms locale={locale} fetchTerms={fetchTerms} />
    </div>
  );
}
