'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type {
  ReportGranularity,
  SellerMoneyReport,
  SellerProductsReport,
  SellerSalesReport,
  SellerTrafficReport,
} from '@shopnetic/contracts';
import { AreaChart, BarChart, Button, Skeleton, StatusBadge, cn } from '@shopnetic/ui';
import {
  GRANULARITIES,
  detectPreset,
  formatCount,
  formatMinorUsd,
  presetToRange,
  validateCustomRange,
  type RangeValidationError,
  type ReportPreset,
} from './format';
import { useSellerCan } from '@/features/common/access/seller-access-provider';
import { ReportCsvButton } from './report-csv-button';
import { ReportTiles } from './report-tiles';
import {
  downloadSellerReportCsv,
  fetchSellerMoney,
  fetchSellerProducts,
  fetchSellerSales,
  fetchSellerTraffic,
  fetchSellerTrafficTerms,
  reportErrorOf,
  type ReportLoadError,
  type ReportTab,
} from './reports-api';
import { TrafficPanel } from './traffic-panel';

const PRESET_KEYS: readonly Exclude<ReportPreset, 'custom'>[] = [
  'last7',
  'last30',
  'last90',
  'thisMonth',
  'lastMonth',
  'thisQuarter',
  'thisYear',
];

function ReportsSkeleton() {
  return (
    <div className="space-y-6" data-testid="reports-skeleton">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <Skeleton key={n} className="h-28 w-full rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-72 w-full rounded-xl" />
      <Skeleton className="h-48 w-full rounded-xl" />
    </div>
  );
}

export interface SellerReportsViewProps {
  locale: string;
  initialTab: ReportTab;
  initialFrom: string;
  initialTo: string;
  initialGranularity: ReportGranularity;
  initialSales: SellerSalesReport | null;
  initialProducts: SellerProductsReport | null;
  initialTraffic?: SellerTrafficReport | null;
  initialMoney: SellerMoneyReport | null;
  initialError?: ReportLoadError | null;
  fetchSales?: typeof fetchSellerSales;
  fetchProducts?: typeof fetchSellerProducts;
  fetchTraffic?: typeof fetchSellerTraffic;
  fetchTerms?: typeof fetchSellerTrafficTerms;
  fetchMoney?: typeof fetchSellerMoney;
  downloadCsv?: typeof downloadSellerReportCsv;
}

export function SellerReportsView({
  locale,
  initialTab,
  initialFrom,
  initialTo,
  initialGranularity,
  initialSales,
  initialProducts,
  initialTraffic = null,
  initialMoney,
  initialError = null,
  fetchSales = fetchSellerSales,
  fetchProducts = fetchSellerProducts,
  fetchTraffic = fetchSellerTraffic,
  fetchTerms = fetchSellerTrafficTerms,
  fetchMoney = fetchSellerMoney,
  downloadCsv = downloadSellerReportCsv,
}: SellerReportsViewProps) {
  const t = useTranslations('reports');
  const can = useSellerCan();
  const tabs = (['sales', 'products', 'traffic', 'money'] as const).filter((tabKey) =>
    can(tabKey === 'money' ? 'seller:finance:read' : 'seller.analytics:read'),
  );

  const [tab, setTab] = useState<ReportTab>(initialTab);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [granularity, setGranularity] = useState<ReportGranularity>(initialGranularity);
  const [preset, setPreset] = useState<ReportPreset>(() => detectPreset(initialFrom, initialTo));
  const [customFrom, setCustomFrom] = useState(initialFrom);
  const [customTo, setCustomTo] = useState(initialTo);
  const [rangeError, setRangeError] = useState<RangeValidationError | null>(null);

  const [sales, setSales] = useState<SellerSalesReport | null>(initialSales);
  const [products, setProducts] = useState<SellerProductsReport | null>(initialProducts);
  const [traffic, setTraffic] = useState<SellerTrafficReport | null>(initialTraffic);
  const [money, setMoney] = useState<SellerMoneyReport | null>(initialMoney);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<ReportLoadError | null>(null);
  const [error, setError] = useState<ReportLoadError | null>(initialError);
  const reqSeq = useRef(0);

  const syncUrl = useCallback(
    (nextTab: ReportTab, nextFrom: string, nextTo: string, nextG: ReportGranularity) => {
      const sp = new URLSearchParams({
        tab: nextTab,
        from: nextFrom,
        to: nextTo,
        g: nextG,
      });
      // Not `router.replace`: offline it falls back to a full page load and the page is lost.
      window.history.replaceState(null, '', `?${sp.toString()}`);
    },
    [],
  );

  const loadData = useCallback(
    async (nextTab: ReportTab, nextFrom: string, nextTo: string, nextG: ReportGranularity) => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(null);
      setLoadMoreError(null);
      try {
        if (nextTab === 'sales') {
          const data = await fetchSales({ from: nextFrom, to: nextTo, granularity: nextG });
          if (reqSeq.current === seq) setSales(data);
        } else if (nextTab === 'products') {
          const data = await fetchProducts({ from: nextFrom, to: nextTo, granularity: nextG });
          if (reqSeq.current === seq) setProducts(data);
        } else if (nextTab === 'traffic') {
          const data = await fetchTraffic({ from: nextFrom, to: nextTo, granularity: nextG });
          if (reqSeq.current === seq) setTraffic(data);
        } else {
          const data = await fetchMoney({ from: nextFrom, to: nextTo, granularity: nextG });
          if (reqSeq.current === seq) setMoney(data);
        }
      } catch (err: unknown) {
        if (reqSeq.current === seq) setError(reportErrorOf(err));
      } finally {
        if (reqSeq.current === seq) setLoading(false);
      }
    },
    [fetchMoney, fetchProducts, fetchSales, fetchTraffic],
  );

  const applyParams = (
    nextTab: ReportTab,
    nextFrom: string,
    nextTo: string,
    nextG: ReportGranularity,
  ) => {
    setTab(nextTab);
    setFrom(nextFrom);
    setTo(nextTo);
    setGranularity(nextG);
    setRangeError(null);
    syncUrl(nextTab, nextFrom, nextTo, nextG);
    void loadData(nextTab, nextFrom, nextTo, nextG);
  };

  const onPresetChange = (nextPreset: ReportPreset) => {
    setPreset(nextPreset);
    setRangeError(null);
    if (nextPreset === 'custom') {
      setCustomFrom(from);
      setCustomTo(to);
      return;
    }
    const r = presetToRange(nextPreset);
    setCustomFrom(r.from);
    setCustomTo(r.to);
    applyParams(tab, r.from, r.to, granularity);
  };

  const onApplyCustom = () => {
    const err = validateCustomRange(customFrom, customTo);
    if (err) {
      setRangeError(err);
      return;
    }
    setPreset('custom');
    applyParams(tab, customFrom, customTo, granularity);
  };

  const onLoadMoreProducts = async () => {
    if (!products?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const next = await fetchProducts({
        from,
        to,
        granularity,
        cursor: products.nextCursor,
      });
      setProducts((prev) =>
        prev
          ? {
              ...next,
              rows: [...prev.rows, ...next.rows],
            }
          : next,
      );
    } catch (err: unknown) {
      setLoadMoreError(reportErrorOf(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const onLoadMoreTraffic = async () => {
    if (!traffic?.nextCursor || loadingMore) return;
    const seq = reqSeq.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const next = await fetchTraffic({ from, to, granularity, cursor: traffic.nextCursor });
      // The range may have changed while this page was on its way.
      if (reqSeq.current !== seq) return;
      setTraffic((prev) => (prev ? { ...next, rows: [...prev.rows, ...next.rows] } : next));
    } catch (err: unknown) {
      if (reqSeq.current === seq) setLoadMoreError(reportErrorOf(err));
    } finally {
      setLoadingMore(false);
    }
  };

  const activeMeta = { sales, products, traffic, money }[tab]?.meta;

  const salesAreaData = useMemo(
    () =>
      (sales?.series ?? []).map((p) => ({
        bucket: p.bucket,
        grossSales: Number(p.grossSalesMinor) / 100,
        netSales: Number(p.netSalesMinor) / 100,
      })),
    [sales],
  );

  const salesBarData = useMemo(
    () =>
      (sales?.series ?? []).map((p) => ({
        bucket: p.bucket,
        paidParcels: p.paidParcels,
        units: p.units,
      })),
    [sales],
  );

  const moneyBarData = useMemo(
    () =>
      (money?.series ?? []).map((p) => ({
        bucket: p.bucket,
        commission: Number(p.commissionMinor) / 100,
        refunds: Number(p.refundMinor) / 100,
        payouts:
          (Number(p.payoutTransferMinor) +
            Number(p.payoutOutsideMinor) -
            Number(p.payoutTransferReversalMinor)) /
          100,
      })),
    [money],
  );

  const showCommReversal = useMemo(
    () => (money?.series ?? []).some((r) => r.commissionReversalMinor !== '0'),
    [money],
  );
  const showChargebackLost = useMemo(
    () => (money?.series ?? []).some((r) => r.chargebackLostMinor !== '0'),
    [money],
  );

  const visibleMoneyTiles = useMemo(
    () =>
      (money?.tiles ?? []).filter((tile) => {
        if (tile.key === 'commissionReversal') return showCommReversal;
        if (tile.key === 'chargebackLost') return showChargebackLost;
        return true;
      }),
    [money, showChargebackLost, showCommReversal],
  );

  const salesIsEmpty = useMemo(
    () =>
      sales !== null &&
      sales.series.every(
        (s) => s.grossSalesMinor === '0' && s.refundsMinor === '0' && s.paidParcels === 0,
      ),
    [sales],
  );

  const moneyIsEmpty = useMemo(
    () =>
      money !== null &&
      money.series.every(
        (s) =>
          s.commissionMinor === '0' &&
          s.refundMinor === '0' &&
          s.payoutTransferMinor === '0' &&
          s.payoutOutsideMinor === '0' &&
          s.reserveHoldMinor === '0' &&
          s.reserveReleaseMinor === '0' &&
          s.owedOffsetMinor === '0' &&
          s.commissionReversalMinor === '0' &&
          s.chargebackLostMinor === '0',
      ),
    [money],
  );

  const usdFormatter = useCallback(
    (v: number) =>
      new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(v),
    [locale],
  );

  return (
    <div className="space-y-6" data-testid="seller-reports-page">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b pb-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground" data-testid="reports-utc-note">
            {t('daysInUtc')}
          </span>
          {activeMeta?.provisional ? (
            <span title={t('provisionalTooltip')} data-testid="reports-provisional-badge">
              <StatusBadge tone="warning">{t('provisional')}</StatusBadge>
            </span>
          ) : null}
          <ReportCsvButton
            tab={tab}
            from={from}
            to={to}
            granularity={granularity}
            download={downloadCsv}
          />
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label={t('title')}
        className="flex flex-wrap items-center gap-2 border-b pb-2"
      >
        {tabs.map((tabKey) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={tab === tabKey}
            data-testid={`report-tab-${tabKey}`}
            onClick={() => applyParams(tabKey, from, to, granularity)}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              tab === tabKey
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {t(`tabs.${tabKey}`)}
          </button>
        ))}
      </div>

      {/* Range presets, custom dates, and granularity */}
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_KEYS.map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={preset === p ? 'primary' : 'outline'}
                onClick={() => onPresetChange(p)}
                data-testid={`preset-${p}`}
              >
                {t(`presets.${p}`)}
              </Button>
            ))}
            <Button
              type="button"
              size="sm"
              variant={preset === 'custom' ? 'primary' : 'outline'}
              onClick={() => onPresetChange('custom')}
              data-testid="preset-custom"
            >
              {t('presets.custom')}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="report-granularity"
              className="text-xs font-medium text-muted-foreground"
            >
              {t('granularity.label')}
            </label>
            <select
              id="report-granularity"
              value={granularity}
              onChange={(e) => applyParams(tab, from, to, e.target.value as ReportGranularity)}
              disabled={tab === 'products'}
              data-testid="report-granularity"
              className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            >
              {GRANULARITIES.map((g) => (
                <option key={g} value={g}>
                  {t(`granularity.${g}`)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {preset === 'custom' ? (
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div className="space-y-1">
              <label htmlFor="report-from" className="block text-xs text-muted-foreground">
                {t('range.from')}
              </label>
              <input
                id="report-from"
                type="date"
                value={customFrom}
                onChange={(e) => {
                  setCustomFrom(e.target.value);
                  setRangeError(null);
                }}
                data-testid="custom-from"
                className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="report-to" className="block text-xs text-muted-foreground">
                {t('range.to')}
              </label>
              <input
                id="report-to"
                type="date"
                value={customTo}
                onChange={(e) => {
                  setCustomTo(e.target.value);
                  setRangeError(null);
                }}
                data-testid="custom-to"
                className="h-9 rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              />
            </div>
            <Button type="button" size="sm" onClick={onApplyCustom} data-testid="custom-apply">
              {t('range.apply')}
            </Button>
          </div>
        ) : null}

        {rangeError ? (
          <p role="alert" data-testid="range-validation-error" className="text-xs text-destructive">
            {t(`range.${rangeError}`)}
          </p>
        ) : null}
      </div>

      {/* Main Content */}
      {loading ? (
        <ReportsSkeleton />
      ) : error ? (
        <div
          role="alert"
          data-testid="reports-error"
          className="space-y-3 rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground"
        >
          <p>
            {t(
              error === 'offline'
                ? 'offline'
                : tab === 'traffic'
                  ? 'traffic.loadError'
                  : 'loadError',
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadData(tab, from, to, granularity)}
            data-testid="reports-retry"
          >
            {t('retry')}
          </Button>
        </div>
      ) : tab === 'sales' && sales ? (
        <div className="space-y-6" data-testid="reports-sales-panel">
          <ReportTiles tiles={sales.tiles} locale={locale} />

          {salesIsEmpty ? (
            <div
              data-testid="reports-empty"
              className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground"
            >
              {t('empty')}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border bg-card p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-foreground">
                    {t('charts.salesMoneyTitle')}
                  </h2>
                  <AreaChart
                    data={salesAreaData}
                    index="bucket"
                    categories={['grossSales', 'netSales']}
                    colors={['primary', 'success']}
                    seriesLabels={{
                      grossSales: t('charts.grossSales'),
                      netSales: t('charts.netSales'),
                    }}
                    valueFormatter={usdFormatter}
                    ariaLabel={t('charts.salesMoneyTitle')}
                  />
                </div>
                <div className="rounded-xl border bg-card p-4 space-y-3">
                  <h2 className="text-sm font-semibold text-foreground">
                    {t('charts.salesVolumeTitle')}
                  </h2>
                  <BarChart
                    data={salesBarData}
                    index="bucket"
                    categories={['paidParcels', 'units']}
                    colors={['primary', 'warning']}
                    seriesLabels={{
                      paidParcels: t('charts.paidParcels'),
                      units: t('charts.units'),
                    }}
                    valueFormatter={(v) => formatCount(v, locale)}
                    ariaLabel={t('charts.salesVolumeTitle')}
                  />
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">{t('tables.bucket')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.paidParcels')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.grossSales')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.sellerDiscount')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.refunds')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.netSales')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.tax')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.commission')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {sales.series.map((row) => (
                      <tr key={row.bucket} className="tabular-nums">
                        <td className="px-4 py-2.5 font-mono text-xs">{row.bucket}</td>
                        <td className="px-4 py-2.5 text-right">
                          {formatCount(row.paidParcels, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">{formatCount(row.units, locale)}</td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.grossSalesMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.sellerDiscountMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.refundsMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium">
                          {formatMinorUsd(row.netSalesMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.taxCollectedMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.commissionMinor, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : tab === 'products' && products ? (
        <div className="space-y-4" data-testid="reports-products-panel">
          {products.rows.length === 0 ? (
            <div
              data-testid="reports-empty"
              className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground"
            >
              {t('empty')}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">{t('tables.product')}</th>
                      <th className="px-4 py-2.5 font-medium">{t('tables.sku')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.itemSales')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.refundedUnits')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.refundedItem')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.netItemSales')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {products.rows.map((row) => (
                      <tr key={row.variantId} className="tabular-nums">
                        <td className="px-4 py-2.5 font-medium">
                          {row.title ?? t('tables.noTitle')}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                          {row.sku ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right">{formatCount(row.units, locale)}</td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.itemSalesMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatCount(row.refundedUnits, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {formatMinorUsd(row.refundedItemMinor, locale)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-medium">
                          {formatMinorUsd(row.netItemSalesMinor, locale)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {loadMoreError ? (
                <p
                  role="alert"
                  data-testid="products-load-more-error"
                  className="text-center text-xs text-destructive"
                >
                  {t(loadMoreError === 'offline' ? 'offline' : 'loadError')}
                </p>
              ) : null}
              {products.nextCursor ? (
                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="outline"
                    loading={loadingMore}
                    disabled={loadingMore}
                    onClick={() => void onLoadMoreProducts()}
                    data-testid="products-load-more"
                  >
                    {loadingMore ? t('tables.loadingMore') : t('tables.loadMore')}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : tab === 'traffic' && traffic ? (
        <TrafficPanel
          report={traffic}
          locale={locale}
          loadingMore={loadingMore}
          loadMoreError={loadMoreError}
          onLoadMore={() => void onLoadMoreTraffic()}
          fetchTerms={fetchTerms}
        />
      ) : tab === 'money' && money ? (
        <div className="space-y-6" data-testid="reports-money-panel">
          {/* Closing Balances */}
          <div className="rounded-xl border bg-card p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-foreground">{t('balances.title')}</h2>
              <Link
                href={`/${locale}/balance`}
                className="text-xs font-medium text-primary hover:underline"
              >
                {t('balances.viewBalance')}
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
              <div>
                <p className="text-xs text-muted-foreground">{t('balances.pending')}</p>
                <p className="text-lg font-bold" data-testid="money-balance-pending">
                  {formatMinorUsd(money.closingBalances.pendingMinor, locale)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('balances.available')}</p>
                <p className="text-lg font-bold" data-testid="money-balance-available">
                  {formatMinorUsd(money.closingBalances.availableMinor, locale)}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('balances.reserve')}</p>
                <p className="text-lg font-bold" data-testid="money-balance-reserve">
                  {formatMinorUsd(money.closingBalances.reserveMinor, locale)}
                </p>
              </div>
            </div>
          </div>

          <ReportTiles tiles={visibleMoneyTiles} locale={locale} />

          {moneyIsEmpty ? (
            <div
              data-testid="reports-empty"
              className="rounded-xl border bg-card p-8 text-center text-sm text-muted-foreground"
            >
              {t('empty')}
            </div>
          ) : (
            <>
              <div className="rounded-xl border bg-card p-4 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {t('charts.moneyMovementTitle')}
                </h2>
                <BarChart
                  data={moneyBarData}
                  index="bucket"
                  categories={['commission', 'refunds', 'payouts']}
                  colors={['primary', 'destructive', 'success']}
                  seriesLabels={{
                    commission: t('charts.commission'),
                    refunds: t('charts.refunds'),
                    payouts: t('charts.payouts'),
                  }}
                  valueFormatter={usdFormatter}
                  ariaLabel={t('charts.moneyMovementTitle')}
                />
              </div>

              <div className="overflow-x-auto rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">{t('tables.bucket')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.commission')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.refunds')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">{t('tables.payouts')}</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.reserveHeld')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.reserveReleased')}
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.owedOffset')}
                      </th>
                      {showCommReversal ? (
                        <th
                          className="px-4 py-2.5 font-medium text-right"
                          data-testid="col-comm-reversal"
                        >
                          {t('tables.commissionReversal')}
                        </th>
                      ) : null}
                      {showChargebackLost ? (
                        <th
                          className="px-4 py-2.5 font-medium text-right"
                          data-testid="col-chargeback-lost"
                        >
                          {t('tables.chargebackLost')}
                        </th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {money.series.map((row) => {
                      const payouts =
                        BigInt(row.payoutTransferMinor) +
                        BigInt(row.payoutOutsideMinor) -
                        BigInt(row.payoutTransferReversalMinor);
                      return (
                        <tr key={row.bucket} className="tabular-nums">
                          <td className="px-4 py-2.5 font-mono text-xs">{row.bucket}</td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(row.commissionMinor, locale)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(row.refundMinor, locale)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(payouts, locale)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(row.reserveHoldMinor, locale)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(row.reserveReleaseMinor, locale)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {formatMinorUsd(row.owedOffsetMinor, locale)}
                          </td>
                          {showCommReversal ? (
                            <td className="px-4 py-2.5 text-right">
                              {formatMinorUsd(row.commissionReversalMinor, locale)}
                            </td>
                          ) : null}
                          {showChargebackLost ? (
                            <td className="px-4 py-2.5 text-right">
                              {formatMinorUsd(row.chargebackLostMinor, locale)}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
