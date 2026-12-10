'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { AdminOperationsReport, AdminSalesReport } from '@shopnetic/contracts';
import { Button, Skeleton, StatusBadge } from '@shopnetic/ui';
import { ReportTiles } from './report-tiles';
import {
  computePresetRange,
  fetchAdminOperationsReport,
  fetchAdminSalesReport,
} from './reports-api';

const BASE_TILE_KEYS = new Set(['grossSales', 'orders', 'netSales', 'refunds']);
const FINANCE_TILE_KEYS = new Set(['commission', 'platformNet']);

export interface AdminDashboardViewProps {
  locale: string;
  basePath: string;
  email: string;
  canReadReports: boolean;
  canReadFinance: boolean;
}

export function AdminDashboardView({
  locale,
  basePath,
  email,
  canReadReports,
  canReadFinance,
}: AdminDashboardViewProps) {
  const t = useTranslations('reports');
  const tCommon = useTranslations('common');

  const [sales, setSales] = useState<AdminSalesReport | null>(null);
  const [ops, setOps] = useState<AdminOperationsReport | null>(null);
  const [loading, setLoading] = useState(canReadReports);
  const [error, setError] = useState(false);
  const [nonce, setNonce] = useState(0);

  const range = useMemo(() => computePresetRange('last30'), []);

  useEffect(() => {
    if (!canReadReports) return;
    const controller = new AbortController();
    setLoading(true);
    setError(false);

    Promise.all([
      fetchAdminSalesReport(
        { from: range.from, to: range.to, granularity: 'day' },
        controller.signal,
      ),
      fetchAdminOperationsReport(
        { from: range.from, to: range.to, granularity: 'day' },
        controller.signal,
      ),
    ])
      .then(([s, o]) => {
        if (controller.signal.aborted) return;
        setSales(s);
        setOps(o);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [canReadReports, range, nonce]);

  const visibleTiles = useMemo(() => {
    if (!sales) return [];
    return sales.tiles.filter((tile) => {
      if (BASE_TILE_KEYS.has(tile.key)) return true;
      if (canReadFinance && FINANCE_TILE_KEYS.has(tile.key)) return true;
      return false;
    });
  }, [sales, canReadFinance]);

  const queueLinks = useMemo(
    () => [
      { key: 'kycPending' as const, href: `/${locale}/${basePath}/sellers/kyc` },
      { key: 'proposalsPending' as const, href: `/${locale}/${basePath}/catalog/review-queue` },
      { key: 'fraudReportsOpen' as const, href: `/${locale}/${basePath}/disputes?tab=reports` },
      { key: 'disputesOpen' as const, href: `/${locale}/${basePath}/disputes` },
      { key: 'parcelsLate' as const, href: `/${locale}/${basePath}/orders` },
    ],
    [locale, basePath],
  );

  return (
    <main className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{tCommon('dashboard')}</h1>
          {email && (
            <p className="mt-1 text-sm text-muted-foreground">
              {t('dashboard.signedInAs', { email })}
            </p>
          )}
        </div>

        {canReadReports && (
          <div className="flex items-center gap-2">
            {sales?.meta.provisional && (
              <span title={t('provisionalHint')}>
                <StatusBadge tone="warning">{t('provisional')}</StatusBadge>
              </span>
            )}
            <a
              href={`/${locale}/${basePath}/reports`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              <span>{t('dashboard.viewAllReports')}</span>
              <ArrowRight className="size-4" aria-hidden />
            </a>
          </div>
        )}
      </div>

      {canReadReports && loading && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: canReadFinance ? 6 : 4 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-lg" />
          ))}
        </div>
      )}

      {canReadReports && !loading && error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <span>{t('states.error')}</span>
          <Button size="sm" variant="outline" onClick={() => setNonce((n) => n + 1)}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
            {t('states.retry')}
          </Button>
        </div>
      )}

      {canReadReports && !loading && !error && sales && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">{t('dashboard.last30Days')}</h2>
            <span className="text-xs text-muted-foreground">{t('daysInUtc')}</span>
          </div>
          <ReportTiles
            tiles={visibleTiles}
            labelForKey={(k) => t(`tiles.${k}`)}
            vsPreviousLabel={t('tiles.vsPrevious')}
            vsLastYearLabel={t('tiles.vsLastYear')}
          />
        </section>
      )}

      {canReadReports && !loading && !error && ops && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">{t('dashboard.queuesTitle')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {queueLinks.map((q) => (
              <a
                key={q.key}
                href={q.href}
                data-testid={`dashboard-queue-${q.key}`}
                className="rounded-lg border border-border bg-card p-3.5 shadow-sm transition-colors hover:bg-muted/40"
              >
                <p className="text-xs text-muted-foreground">{t(`rightNow.${q.key}`)}</p>
                <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                  {ops.rightNow[q.key]}
                </p>
              </a>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
