'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, RefreshCw } from 'lucide-react';
import {
  formatMoney,
  type AdminCampaign,
  type AdminCampaignResultsResponse,
  type CampaignResultsView,
  type ExportFormat,
} from '@shopnetic/contracts';
import { Button, Skeleton, notify } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { exportCampaignResultsCsv, getCampaignResults } from './api';
import { campaignErrorKey, dateTime } from './campaign-display';

export interface CampaignResultsProps {
  campaign: AdminCampaign;
  locale: string;
}

/**
 * plan/49 CM-T40 / CM-T41: campaign sales, discount, platform share, and per-offer/seller breakdown.
 * Hidden when the campaign has not started (409 CAMPAIGN_RESULTS_NOT_READY).
 */
export function CampaignResults({ campaign, locale }: CampaignResultsProps) {
  const t = useTranslations('campaigns.results');
  const tc = useTranslations('campaigns');

  const [view, setView] = useState<CampaignResultsView>('entries');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminCampaignResultsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [notReady, setNotReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState<ExportFormat | null>(null);

  const requestNo = useRef(0);
  const exportInFlight = useRef(false);

  const load = useCallback(
    async (opts: { background: boolean }): Promise<void> => {
      const no = ++requestNo.current;
      if (opts.background) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setData(null);
      }
      setError(null);

      try {
        const next = await getCampaignResults(campaign.id, { view, page });
        if (no !== requestNo.current) return;
        setNotReady(false);
        setData(next);
      } catch (err) {
        if (no !== requestNo.current) return;
        if (err instanceof AdminApiError && err.code === 'CAMPAIGN_RESULTS_NOT_READY') {
          setNotReady(true);
          return;
        }
        const key = campaignErrorKey(err);
        setError(key === 'offline' ? tc('errors.offline') : t('loadError'));
      } finally {
        if (no === requestNo.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [campaign.id, page, t, tc, view],
  );

  useEffect(() => {
    void load({ background: false });
  }, [load]);

  async function handleExport(format: ExportFormat): Promise<void> {
    if (exportInFlight.current) return;
    exportInFlight.current = true;
    setExporting(format);
    try {
      await exportCampaignResultsCsv(campaign.id, campaign.slug, view, format);
    } catch (err) {
      const key = campaignErrorKey(err);
      notify.error(key === 'offline' ? tc('errors.offline') : t('exportError'));
    } finally {
      exportInFlight.current = false;
      setExporting(null);
    }
  }

  if (notReady) return null;

  const currency = data?.entries[0]?.currency ?? data?.sellers[0]?.currency ?? 'USD';

  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-5"
      aria-labelledby="admin-campaign-results-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="admin-campaign-results-heading" className="text-base font-semibold">
            {t('title')}
          </h2>
          {data && (
            <p className="text-xs text-muted-foreground">
              {t('asOf', { time: dateTime(data.asOf, locale) })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-lg border p-0.5"
            role="group"
            aria-label={t('viewLabel')}
          >
            <Button
              type="button"
              size="sm"
              variant={view === 'entries' ? 'primary' : 'ghost'}
              aria-pressed={view === 'entries'}
              onClick={() => {
                if (view !== 'entries') {
                  setView('entries');
                  setPage(1);
                }
              }}
            >
              {t('views.entries')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={view === 'sellers' ? 'primary' : 'ghost'}
              aria-pressed={view === 'sellers'}
              onClick={() => {
                if (view !== 'sellers') {
                  setView('sellers');
                  setPage(1);
                }
              }}
            >
              {t('views.sellers')}
            </Button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-10 gap-1.5"
            loading={refreshing}
            disabled={loading || refreshing}
            onClick={() => void load({ background: Boolean(data) })}
          >
            {!refreshing && <RefreshCw className="h-4 w-4" aria-hidden="true" />}
            <span>{t('refresh')}</span>
          </Button>

          {(['csv', 'xlsx'] as const).map((format) => (
            <Button
              key={format}
              type="button"
              size="sm"
              variant="outline"
              className="min-h-10 gap-1.5"
              loading={exporting === format}
              disabled={loading || exporting !== null || Boolean(error)}
              onClick={() => void handleExport(format)}
            >
              {exporting !== format && <Download className="h-4 w-4" aria-hidden="true" />}
              <span>{t(format === 'csv' ? 'exportCsv' : 'exportExcel')}</span>
            </Button>
          ))}
        </div>
      </div>

      {loading && !data && (
        <div className="space-y-3" data-testid="campaign-results-loading">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
          <Skeleton className="h-40 w-full" />
        </div>
      )}

      {error && (
        <div role="alert" className="space-y-3 rounded-lg border p-4 text-center">
          <p className="text-sm text-destructive">{error}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="min-h-10"
            onClick={() => void load({ background: false })}
          >
            {tc('retry')}
          </Button>
        </div>
      )}

      {data && !error && (
        <>
          <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
            <div className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{t('tiles.sales')}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {formatMoney(data.totals.salesMinor, currency, locale)}
              </dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{t('tiles.orders')}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {data.totals.orders.toLocaleString(locale)}
              </dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{t('tiles.units')}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {data.totals.units.toLocaleString(locale)}
              </dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{t('tiles.discount')}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {formatMoney(data.totals.discountMinor, currency, locale)}
              </dd>
            </div>
            <div className="rounded-lg border p-3">
              <dt className="text-xs text-muted-foreground">{t('tiles.platformPaid')}</dt>
              <dd className="mt-1 text-base font-semibold tabular-nums">
                {formatMoney(data.totals.platformPaidMinor, currency, locale)}
              </dd>
              {data.budgetMinor !== null && (
                <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                  {t('budgetUsed', {
                    spent: formatMoney(data.spentMinor, currency, locale),
                    budget: formatMoney(data.budgetMinor, currency, locale),
                  })}
                </p>
              )}
            </div>
          </dl>

          {view === 'entries' ? (
            data.entries.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                {t('empty')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">{t('columns.offer')}</th>
                      <th className="py-2 pr-3 font-medium">{t('columns.shop')}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t('columns.orders')}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t('columns.units')}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t('columns.sales')}</th>
                      <th className="py-2 pr-3 text-right font-medium">{t('columns.discount')}</th>
                      <th className="py-2 pr-3 text-right font-medium">
                        {t('columns.platformPaid')}
                      </th>
                      <th className="py-2 pr-3 text-right font-medium">
                        {t('columns.sellerPaid')}
                      </th>
                      <th className="py-2 text-right font-medium">{t('columns.cancelledUnits')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.entries.map((row) => (
                      <tr key={row.entryId}>
                        <td className="py-2.5 pr-3">
                          <div className="font-medium">{row.productTitle}</div>
                          <div className="text-xs text-muted-foreground">{row.sku}</div>
                        </td>
                        <td className="py-2.5 pr-3 text-muted-foreground">{row.shopName}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{row.orders}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">{row.units}</td>
                        <td className="py-2.5 pr-3 text-right font-medium tabular-nums">
                          {formatMoney(row.salesMinor, row.currency, locale)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {formatMoney(row.discountMinor, row.currency, locale)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {formatMoney(row.platformPaidMinor, row.currency, locale)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums">
                          {formatMoney(row.sellerPaidMinor, row.currency, locale)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                          {row.cancelledUnits}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : data.sellers.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t('empty')}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">{t('columns.shop')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.offers')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.orders')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.units')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.sales')}</th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.discount')}</th>
                    <th className="py-2 pr-3 text-right font-medium">
                      {t('columns.platformPaid')}
                    </th>
                    <th className="py-2 pr-3 text-right font-medium">{t('columns.sellerPaid')}</th>
                    <th className="py-2 text-right font-medium">{t('columns.cancelledUnits')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.sellers.map((row) => (
                    <tr key={row.sellerId}>
                      <td className="py-2.5 pr-3 font-medium">{row.shopName}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.entryCount}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.orders}</td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">{row.units}</td>
                      <td className="py-2.5 pr-3 text-right font-medium tabular-nums">
                        {formatMoney(row.salesMinor, row.currency, locale)}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {formatMoney(row.discountMinor, row.currency, locale)}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {formatMoney(row.platformPaidMinor, row.currency, locale)}
                      </td>
                      <td className="py-2.5 pr-3 text-right tabular-nums">
                        {formatMoney(row.sellerPaidMinor, row.currency, locale)}
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-muted-foreground">
                        {row.cancelledUnits}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <p className="text-xs text-muted-foreground">
                {t('pageOf', { page: data.page, total: data.totalPages })}
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={data.page <= 1 || loading || refreshing}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  {t('prev')}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={data.page >= data.totalPages || loading || refreshing}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {t('next')}
                </Button>
              </div>
            </div>
          )}

          <p className="text-xs text-muted-foreground">{t('returnsNote')}</p>
        </>
      )}
    </section>
  );
}
