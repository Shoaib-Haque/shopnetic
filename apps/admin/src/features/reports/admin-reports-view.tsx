'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Download, RefreshCw, X } from 'lucide-react';
import {
  REPORT_MAX_RANGE_DAYS,
  type AdminCategoriesReport,
  type AdminMoneyReport,
  type AdminOperationsReport,
  type AdminProductsReport,
  type AdminSalesReport,
  type AdminSellersReport,
  type ReportGranularity,
  type ExportFormat,
} from '@shopnetic/contracts';
import { AreaChart, BarChart, Button, Skeleton, StatusBadge, cn } from '@shopnetic/ui';
import { AdminApiError } from '@/features/admin-api/client';
import { useUrlParamsSync } from '@/hooks/use-url-params-sync';
import { formatMinorMoney, ReportTiles } from './report-tiles';
import {
  computePresetRange,
  downloadAdminReportCsv,
  fetchAdminCategoriesReport,
  fetchAdminMoneyReport,
  fetchAdminOperationsReport,
  fetchAdminProductsReport,
  fetchAdminSalesReport,
  fetchAdminSellersReport,
  resolveCategoryDisplayName,
  resolveSellerDisplayName,
  type AdminReportTab,
  type ReportPreset,
} from './reports-api';

const BASE_TABS: Exclude<AdminReportTab, 'money'>[] = [
  'sales',
  'sellers',
  'categories',
  'products',
  'operations',
];

const PRESETS: Exclude<ReportPreset, 'custom'>[] = [
  'today',
  'last7',
  'last30',
  'thisMonth',
  'lastMonth',
  'last90',
];

const GRANULARITIES: ReportGranularity[] = ['day', 'week', 'month'];

function isOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof AdminApiError && err.status === 0) return true;
  return false;
}

function toChartDollars(minor: string): number {
  return Number(minor) / 100;
}

export interface AdminReportsViewProps {
  locale: string;
  basePath: string;
  canReadFinance: boolean;
  initialTab?: AdminReportTab | undefined;
  initialSellerId?: string | undefined;
  initialCategoryId?: string | undefined;
}

export function AdminReportsView({
  locale,
  basePath,
  canReadFinance,
  initialTab = 'sales',
  initialSellerId,
  initialCategoryId,
}: AdminReportsViewProps) {
  const t = useTranslations('reports');

  const tabs: AdminReportTab[] = useMemo(
    () => (canReadFinance ? [...BASE_TABS, 'money'] : [...BASE_TABS]),
    [canReadFinance],
  );

  const safeInitialTab: AdminReportTab =
    initialTab === 'money' && !canReadFinance ? 'sales' : initialTab;

  const [tab, setTab] = useState<AdminReportTab>(safeInitialTab);
  const [preset, setPreset] = useState<ReportPreset>('last30');
  const initialRange = useMemo(() => computePresetRange('last30'), []);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [customFrom, setCustomFrom] = useState(initialRange.from);
  const [customTo, setCustomTo] = useState(initialRange.to);
  const [granularity, setGranularity] = useState<ReportGranularity>(initialRange.granularity);

  const [sellerFilter, setSellerFilter] = useState<{ id: string; name: string | null } | null>(
    initialSellerId ? { id: initialSellerId, name: null } : null,
  );
  const [categoryFilter, setCategoryFilter] = useState<{ id: string; name: string | null } | null>(
    initialCategoryId ? { id: initialCategoryId, name: null } : null,
  );
  const [categoryTrail, setCategoryTrail] = useState<Array<{ id: string; name: string }>>([]);
  const [customRangeError, setCustomRangeError] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorKind, setErrorKind] = useState<
    'offline' | 'generic' | 'seller_not_found' | 'category_not_found' | null
  >(null);
  const [csvDownloading, setCsvDownloading] = useState<ExportFormat | null>(null);
  const csvInFlightRef = useRef(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const [salesData, setSalesData] = useState<AdminSalesReport | null>(null);
  const [sellersData, setSellersData] = useState<AdminSellersReport | null>(null);
  const [categoriesData, setCategoriesData] = useState<AdminCategoriesReport | null>(null);
  const [productsData, setProductsData] = useState<AdminProductsReport | null>(null);
  const [opsData, setOpsData] = useState<AdminOperationsReport | null>(null);
  const [moneyData, setMoneyData] = useState<AdminMoneyReport | null>(null);

  const activeParentId = categoryTrail[categoryTrail.length - 1]?.id;

  useUrlParamsSync({
    tab,
    sellerId: sellerFilter?.id,
    categoryId: categoryFilter?.id,
  });

  useEffect(() => {
    if (!sellerFilter || sellerFilter.name !== null) return;
    const controller = new AbortController();
    void resolveSellerDisplayName(sellerFilter.id, controller.signal).then((resolved) => {
      if (controller.signal.aborted || resolved === undefined) return;
      setSellerFilter((prev) =>
        prev && prev.id === sellerFilter.id
          ? { ...prev, name: resolved ?? t('filters.notFound') }
          : prev,
      );
    });
    return () => controller.abort();
  }, [sellerFilter, t]);

  useEffect(() => {
    if (!categoryFilter || categoryFilter.name !== null) return;
    const controller = new AbortController();
    void resolveCategoryDisplayName(categoryFilter.id, controller.signal).then((resolved) => {
      if (controller.signal.aborted || resolved === undefined) return;
      setCategoryFilter((prev) =>
        prev && prev.id === categoryFilter.id
          ? { ...prev, name: resolved ?? t('filters.notFound') }
          : prev,
      );
    });
    return () => controller.abort();
  }, [categoryFilter, t]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setErrorKind(null);
    setCsvError(null);

    const run = async () => {
      try {
        if (tab === 'sales') {
          const res = await fetchAdminSalesReport(
            {
              from,
              to,
              granularity,
              ...(sellerFilter ? { sellerId: sellerFilter.id } : {}),
              ...(categoryFilter ? { categoryId: categoryFilter.id } : {}),
            },
            controller.signal,
          );
          if (!controller.signal.aborted) setSalesData(res);
        } else if (tab === 'sellers') {
          const res = await fetchAdminSellersReport({ from, to, granularity }, controller.signal);
          if (!controller.signal.aborted) setSellersData(res);
        } else if (tab === 'categories') {
          const res = await fetchAdminCategoriesReport(
            {
              from,
              to,
              granularity,
              ...(activeParentId ? { parentId: activeParentId } : {}),
            },
            controller.signal,
          );
          if (!controller.signal.aborted) setCategoriesData(res);
        } else if (tab === 'products') {
          const res = await fetchAdminProductsReport(
            {
              from,
              to,
              granularity,
              ...(sellerFilter ? { sellerId: sellerFilter.id } : {}),
              ...(categoryFilter ? { categoryId: categoryFilter.id } : {}),
            },
            controller.signal,
          );
          if (!controller.signal.aborted) setProductsData(res);
        } else if (tab === 'operations') {
          const res = await fetchAdminOperationsReport(
            { from, to, granularity },
            controller.signal,
          );
          if (!controller.signal.aborted) setOpsData(res);
        } else if (tab === 'money') {
          const res = await fetchAdminMoneyReport({ from, to, granularity }, controller.signal);
          if (!controller.signal.aborted) setMoneyData(res);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof AdminApiError && err.status === 404) {
          if (err.code === 'SELLER_NOT_FOUND' || (sellerFilter && !categoryFilter)) {
            setErrorKind('seller_not_found');
            return;
          }
          if (categoryFilter || activeParentId) {
            setErrorKind('category_not_found');
            return;
          }
        }
        setErrorKind(isOfflineError(err) ? 'offline' : 'generic');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void run();
    return () => controller.abort();
  }, [tab, from, to, granularity, sellerFilter, categoryFilter, activeParentId, reloadNonce]);

  const handlePresetClick = useCallback((p: Exclude<ReportPreset, 'custom'>) => {
    const r = computePresetRange(p);
    setPreset(p);
    setFrom(r.from);
    setTo(r.to);
    setCustomFrom(r.from);
    setCustomTo(r.to);
    setGranularity(r.granularity);
    setCustomRangeError(null);
  }, []);

  const handleCustomApply = useCallback(() => {
    if (!customFrom || !customTo) return;
    if (customFrom > customTo) {
      setCustomRangeError(t('presets.invalidOrder'));
      return;
    }
    const diffDays =
      Math.floor(
        (Date.parse(`${customTo}T00:00:00Z`) - Date.parse(`${customFrom}T00:00:00Z`)) / 86_400_000,
      ) + 1;
    if (diffDays > REPORT_MAX_RANGE_DAYS) {
      setCustomRangeError(t('presets.maxRange', { max: REPORT_MAX_RANGE_DAYS }));
      return;
    }
    setCustomRangeError(null);
    setPreset('custom');
    setFrom(customFrom);
    setTo(customTo);
  }, [customFrom, customTo, t]);

  const handleLoadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      if (tab === 'sellers' && sellersData?.nextCursor) {
        const next = await fetchAdminSellersReport({
          from,
          to,
          granularity,
          cursor: sellersData.nextCursor,
        });
        setSellersData((prev) => (prev ? { ...next, rows: [...prev.rows, ...next.rows] } : next));
      } else if (tab === 'categories' && categoriesData?.nextCursor) {
        const next = await fetchAdminCategoriesReport({
          from,
          to,
          granularity,
          ...(activeParentId ? { parentId: activeParentId } : {}),
          cursor: categoriesData.nextCursor,
        });
        setCategoriesData((prev) =>
          prev ? { ...next, rows: [...prev.rows, ...next.rows] } : next,
        );
      } else if (tab === 'products' && productsData?.nextCursor) {
        const next = await fetchAdminProductsReport({
          from,
          to,
          granularity,
          ...(sellerFilter ? { sellerId: sellerFilter.id } : {}),
          ...(categoryFilter ? { categoryId: categoryFilter.id } : {}),
          cursor: productsData.nextCursor,
        });
        setProductsData((prev) => (prev ? { ...next, rows: [...prev.rows, ...next.rows] } : next));
      }
    } catch {
      setErrorKind('generic');
    } finally {
      setLoadingMore(false);
    }
  }, [
    tab,
    from,
    to,
    granularity,
    sellersData,
    categoriesData,
    productsData,
    activeParentId,
    sellerFilter,
    categoryFilter,
  ]);

  const handleDownload = useCallback(
    async (format: ExportFormat) => {
      if (csvInFlightRef.current) return;
      csvInFlightRef.current = true;
      setCsvDownloading(format);
      setCsvError(null);
      try {
        await downloadAdminReportCsv(
          tab,
          {
            from,
            to,
            granularity,
            ...(tab === 'sales' || tab === 'products'
              ? {
                  ...(sellerFilter ? { sellerId: sellerFilter.id } : {}),
                  ...(categoryFilter ? { categoryId: categoryFilter.id } : {}),
                }
              : {}),
            ...(tab === 'categories' && activeParentId ? { parentId: activeParentId } : {}),
          },
          format,
        );
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 429) {
          setCsvError(t('csv.rateLimited'));
        } else if (err instanceof AdminApiError && err.code === 'EXPORT_TOO_LARGE') {
          setCsvError(t('csv.tooLarge'));
        } else {
          setCsvError(t('csv.error'));
        }
      } finally {
        csvInFlightRef.current = false;
        setCsvDownloading(null);
      }
    },
    [tab, from, to, granularity, sellerFilter, categoryFilter, activeParentId, t],
  );

  const activeMeta = useMemo(() => {
    if (tab === 'sales') return salesData?.meta ?? null;
    if (tab === 'sellers') return sellersData?.meta ?? null;
    if (tab === 'categories') return categoriesData?.meta ?? null;
    if (tab === 'products') return productsData?.meta ?? null;
    if (tab === 'operations') return opsData?.meta ?? null;
    return moneyData?.meta ?? null;
  }, [tab, salesData, sellersData, categoriesData, productsData, opsData, moneyData]);

  const isCategoryMode = Boolean(categoryFilter);
  const isSellerMode = Boolean(sellerFilter) && !isCategoryMode;

  const salesChartData = useMemo(
    () =>
      (salesData?.series ?? []).map((p) => ({
        bucket: p.bucket,
        grossSales: toChartDollars(p.grossSalesMinor ?? '0'),
        netSales: toChartDollars(p.netSalesMinor ?? '0'),
        itemSales: toChartDollars(p.itemSalesMinor),
        netItemSales: toChartDollars(p.netItemSalesMinor ?? '0'),
        orders: p.orders ?? 0,
      })),
    [salesData],
  );

  const opsChartData = useMemo(
    () =>
      (opsData?.series ?? []).map((p) => ({
        bucket: p.bucket,
        disputesOpened: p.disputesOpened,
        disputesResolved: p.disputesResolved,
      })),
    [opsData],
  );

  const moneyChartData = useMemo(
    () =>
      (moneyData?.series ?? []).map((p) => ({
        bucket: p.bucket,
        commission: toChartDollars(p.commissionMinor),
        platformNet: toChartDollars(p.platformNetMinor),
      })),
    [moneyData],
  );

  const queueLinks = useMemo(
    () => [
      {
        key: 'kycPending' as const,
        href: `/${locale}/${basePath}/sellers/kyc`,
      },
      {
        key: 'proposalsPending' as const,
        href: `/${locale}/${basePath}/catalog/review-queue`,
      },
      {
        key: 'fraudReportsOpen' as const,
        href: `/${locale}/${basePath}/disputes?tab=reports`,
      },
      {
        key: 'disputesOpen' as const,
        href: `/${locale}/${basePath}/disputes`,
      },
      {
        key: 'parcelsLate' as const,
        href: `/${locale}/${basePath}/orders`,
      },
    ],
    [locale, basePath],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-muted-foreground">
            {t('daysInUtc')}
          </span>
          {activeMeta?.provisional && (
            <span title={t('provisionalHint')}>
              <StatusBadge tone="warning">{t('provisional')}</StatusBadge>
            </span>
          )}
          {(['csv', 'xlsx'] as const).map((format) => (
            <Button
              key={format}
              variant="outline"
              size="sm"
              onClick={() => void handleDownload(format)}
              disabled={
                csvDownloading !== null ||
                loading ||
                errorKind === 'seller_not_found' ||
                errorKind === 'category_not_found'
              }
              data-testid={`reports-${format}-button`}
            >
              <Download className="mr-1.5 size-4" aria-hidden />
              {csvDownloading === format
                ? t('csv.downloading')
                : t(format === 'csv' ? 'csv.download' : 'csv.downloadExcel')}
            </Button>
          ))}
        </div>
      </div>

      {csvError && (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {csvError}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="tablist">
        {tabs.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            data-testid={`report-tab-${item}`}
            onClick={() => setTab(item)}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              tab === item
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {t(`tabs.${item}`)}
          </button>
        ))}
      </div>

      {/* Presets & Granularity */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <Button
              key={p}
              type="button"
              size="sm"
              variant={preset === p ? 'primary' : 'outline'}
              onClick={() => handlePresetClick(p)}
              data-testid={`preset-${p}`}
            >
              {t(`presets.${p}`)}
            </Button>
          ))}
          <div className="ml-2 flex flex-wrap items-center gap-1.5">
            <input
              type="date"
              aria-label={t('presets.from')}
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            />
            <span className="text-xs text-muted-foreground">–</span>
            <input
              type="date"
              aria-label={t('presets.to')}
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            />
            <Button type="button" size="sm" variant="outline" onClick={handleCustomApply}>
              {t('presets.apply')}
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs text-muted-foreground">{t('granularity.label')}:</span>
          {GRANULARITIES.map((g) => (
            <Button
              key={g}
              type="button"
              size="sm"
              variant={granularity === g ? 'primary' : 'ghost'}
              onClick={() => setGranularity(g)}
            >
              {t(`granularity.${g}`)}
            </Button>
          ))}
        </div>
      </div>

      {customRangeError && (
        <div
          role="alert"
          data-testid="custom-range-error"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {customRangeError}
        </div>
      )}

      {/* Active Seller / Category filter chips */}
      {(sellerFilter || categoryFilter) && (
        <div className="flex flex-wrap items-center gap-2">
          {sellerFilter && (
            <span
              data-testid="seller-filter-chip"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium text-foreground"
            >
              {t('filters.sellerChip', { name: sellerFilter.name ?? t('filters.loadingName') })}
              <button
                type="button"
                onClick={() => setSellerFilter(null)}
                aria-label={t('filters.clearFilter')}
                className="rounded-full p-0.5 hover:bg-background"
              >
                <X className="size-3" />
              </button>
            </span>
          )}
          {categoryFilter && (
            <span
              data-testid="category-filter-chip"
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted px-3 py-1 text-xs font-medium text-foreground"
            >
              {t('filters.categoryChip', { name: categoryFilter.name ?? t('filters.loadingName') })}
              <button
                type="button"
                onClick={() => setCategoryFilter(null)}
                aria-label={t('filters.clearFilter')}
                className="rounded-full p-0.5 hover:bg-background"
              >
                <X className="size-3" />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Body States */}
      {loading && (
        <div className="space-y-4" data-testid="reports-loading-skeleton">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-lg" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-lg" />
        </div>
      )}

      {!loading && errorKind && (
        <div
          role="alert"
          data-testid={`reports-error-${errorKind}`}
          className="flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <span>
            {errorKind === 'offline'
              ? t('states.offline')
              : errorKind === 'seller_not_found'
                ? t('states.sellerNotFound')
                : errorKind === 'category_not_found'
                  ? t('states.categoryNotFound')
                  : t('states.error')}
          </span>
          {errorKind === 'seller_not_found' || errorKind === 'category_not_found' ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (errorKind === 'seller_not_found') setSellerFilter(null);
                if (errorKind === 'category_not_found') {
                  setCategoryFilter(null);
                  setCategoryTrail([]);
                }
              }}
              data-testid="reports-clear-not-found-button"
            >
              {t('filters.clearFilter')}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setReloadNonce((n) => n + 1)}
              data-testid="reports-retry-button"
            >
              <RefreshCw className="mr-1.5 size-3.5" aria-hidden />
              {t('states.retry')}
            </Button>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'sales' && salesData && (
        <div className="space-y-6">
          <ReportTiles
            tiles={
              canReadFinance
                ? salesData.tiles
                : salesData.tiles.filter(
                    (tile) => tile.key !== 'commission' && tile.key !== 'platformNet',
                  )
            }
            labelForKey={(k) => t(`tiles.${k}`)}
            vsPreviousLabel={t('tiles.vsPrevious')}
            vsLastYearLabel={t('tiles.vsLastYear')}
          />

          {salesChartData.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t('states.empty')}
            </p>
          ) : (
            <>
              <div className="rounded-xl border bg-card p-4 space-y-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {t('charts.salesOverview')}
                </h2>
                <AreaChart
                  data={salesChartData}
                  index="bucket"
                  categories={
                    isCategoryMode ? ['itemSales', 'netItemSales'] : ['grossSales', 'netSales']
                  }
                  colors={['primary', 'success']}
                  seriesLabels={
                    isCategoryMode
                      ? {
                          itemSales: t('charts.itemSales'),
                          netItemSales: t('charts.netItemSales'),
                        }
                      : {
                          grossSales: t('charts.grossSales'),
                          netSales: t('charts.netSales'),
                        }
                  }
                  valueFormatter={(v) => `$${v.toFixed(2)}`}
                  ariaLabel={t('charts.salesOverview')}
                />
              </div>

              <div className="overflow-x-auto rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">{t('tables.bucket')}</th>
                      {isCategoryMode ? (
                        <>
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.units')}
                          </th>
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
                        </>
                      ) : (
                        <>
                          {!isSellerMode && (
                            <th className="px-4 py-2.5 font-medium text-right">
                              {t('tables.orders')}
                            </th>
                          )}
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.paidParcels')}
                          </th>
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.units')}
                          </th>
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.grossSales')}
                          </th>
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.refunds')}
                          </th>
                          <th className="px-4 py-2.5 font-medium text-right">
                            {t('tables.netSales')}
                          </th>
                          {canReadFinance && (
                            <th className="px-4 py-2.5 font-medium text-right">
                              {t('tables.commission')}
                            </th>
                          )}
                          {canReadFinance && !isSellerMode && (
                            <th className="px-4 py-2.5 font-medium text-right">
                              {t('tables.platformNet')}
                            </th>
                          )}
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {salesData.series.map((row) => (
                      <tr key={row.bucket} className="hover:bg-muted/30">
                        <td className="px-4 py-2 font-mono text-xs">{row.bucket}</td>
                        {isCategoryMode ? (
                          <>
                            <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.itemSalesMinor)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {row.refundedUnits}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.refundedItemMinor ?? '0')}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.netItemSalesMinor ?? '0')}
                            </td>
                          </>
                        ) : (
                          <>
                            {!isSellerMode && (
                              <td className="px-4 py-2 text-right tabular-nums">
                                {row.orders ?? 0}
                              </td>
                            )}
                            <td className="px-4 py-2 text-right tabular-nums">
                              {row.paidParcels ?? 0}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.grossSalesMinor ?? '0')}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.refundsMinor ?? '0')}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatMinorMoney(row.netSalesMinor ?? '0')}
                            </td>
                            {canReadFinance && (
                              <td className="px-4 py-2 text-right tabular-nums">
                                {formatMinorMoney(row.commissionMinor ?? '0')}
                              </td>
                            )}
                            {canReadFinance && !isSellerMode && (
                              <td className="px-4 py-2 text-right tabular-nums">
                                {formatMinorMoney(row.platformNetMinor ?? '0')}
                              </td>
                            )}
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'sellers' && sellersData && (
        <div className="space-y-4">
          {sellersData.rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t('states.empty')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr className="px-4 py-2.5 font-medium text-right">
                    <th className="px-4 py-2.5 font-medium text-left">{t('tables.seller')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      {t('tables.paidParcels')}
                    </th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.grossSales')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      {t('tables.sellerDiscount')}
                    </th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.refunds')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.netSales')}</th>
                    {canReadFinance && (
                      <th className="px-4 py-2.5 font-medium text-right">
                        {t('tables.commission')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sellersData.rows.map((row) => (
                    <tr
                      key={row.sellerId}
                      data-testid={`seller-row-${row.sellerId}`}
                      onClick={() => {
                        setSellerFilter({ id: row.sellerId, name: row.shopName });
                        setTab('sales');
                      }}
                      className="cursor-pointer hover:bg-muted/40"
                    >
                      <td className="px-4 py-2 font-medium text-primary underline-offset-2 hover:underline">
                        {row.shopName}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.paidParcels}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.grossSalesMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.sellerDiscountMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.refundsMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.netSalesMinor)}
                      </td>
                      {canReadFinance && (
                        <td className="px-4 py-2 text-right tabular-nums">
                          {formatMinorMoney(row.commissionMinor)}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {sellersData.nextCursor && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {t('tables.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'categories' && categoriesData && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setCategoryTrail([])}
              className="font-medium text-primary hover:underline"
            >
              {t('filters.breadcrumbAll')}
            </button>
            {categoryTrail.map((crumb, idx) => (
              <span key={crumb.id} className="inline-flex items-center gap-1.5">
                <span className="text-muted-foreground">/</span>
                <button
                  type="button"
                  onClick={() => setCategoryTrail((prev) => prev.slice(0, idx + 1))}
                  className="font-medium text-primary hover:underline"
                >
                  {crumb.name}
                </button>
              </span>
            ))}
          </div>

          {categoriesData.rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t('states.empty')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{t('tables.category')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.itemSales')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      {t('tables.refundedUnits')}
                    </th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      {t('tables.refundedItem')}
                    </th>
                    <th className="px-4 py-2.5 font-medium text-right">
                      {t('tables.netItemSales')}
                    </th>
                    <th className="px-4 py-2.5 font-medium text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {categoriesData.rows.map((row) => (
                    <tr key={row.categoryId} className="hover:bg-muted/30">
                      <td className="px-4 py-2 font-medium">
                        {row.hasChildren ? (
                          <button
                            type="button"
                            onClick={() =>
                              setCategoryTrail((prev) => [
                                ...prev,
                                { id: row.categoryId, name: row.name },
                              ])
                            }
                            className="text-primary underline-offset-2 hover:underline"
                          >
                            {row.name}
                          </button>
                        ) : (
                          row.name
                        )}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.itemSalesMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.refundedUnits}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.refundedItemMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.netItemSalesMinor)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setCategoryFilter({ id: row.categoryId, name: row.name });
                            setTab('sales');
                          }}
                        >
                          {t('tabs.sales')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {categoriesData.nextCursor && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {t('tables.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'products' && productsData && (
        <div className="space-y-4">
          {productsData.rows.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              {t('states.empty')}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border bg-card">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">{t('tables.product')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('tables.sku')}</th>
                    <th className="px-4 py-2.5 font-medium">{t('tables.seller')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.units')}</th>
                    <th className="px-4 py-2.5 font-medium text-right">{t('tables.itemSales')}</th>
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
                <tbody className="divide-y divide-border">
                  {productsData.rows.map((row) => (
                    <tr key={`${row.sellerId}-${row.variantId}`} className="hover:bg-muted/30">
                      <td className="px-4 py-2 font-medium">{row.title}</td>
                      <td className="px-4 py-2 font-mono text-xs text-muted-foreground">
                        {row.sku}
                      </td>
                      <td className="px-4 py-2">{row.shopName}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.units}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.itemSalesMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">{row.refundedUnits}</td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.refundedItemMinor)}
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMinorMoney(row.netItemSalesMinor)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {productsData.nextCursor && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                {t('tables.loadMore')}
              </Button>
            </div>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'operations' && opsData && (
        <div className="space-y-6">
          <div className="rounded-xl border bg-card p-4 space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{t('rightNow.title')}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {queueLinks.map((q) => (
                <a
                  key={q.key}
                  href={q.href}
                  data-testid={`right-now-${q.key}`}
                  className="rounded-lg border border-border bg-muted/20 p-3 transition-colors hover:bg-muted/50"
                >
                  <p className="text-xs text-muted-foreground">{t(`rightNow.${q.key}`)}</p>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">
                    {opsData.rightNow[q.key]}
                  </p>
                </a>
              ))}
            </div>
          </div>

          <ReportTiles
            tiles={opsData.tiles}
            labelForKey={(k) => t(`tiles.${k}`)}
            vsPreviousLabel={t('tiles.vsPrevious')}
            vsLastYearLabel={t('tiles.vsLastYear')}
          />

          {opsChartData.length > 0 && (
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{t('charts.opsOverview')}</h2>
              <BarChart
                data={opsChartData}
                index="bucket"
                categories={['disputesOpened', 'disputesResolved']}
                colors={['warning', 'success']}
                seriesLabels={{
                  disputesOpened: t('charts.disputesOpened'),
                  disputesResolved: t('charts.disputesResolved'),
                }}
                valueFormatter={(v) => String(Math.round(v))}
                ariaLabel={t('charts.opsOverview')}
              />
            </div>
          )}
        </div>
      )}

      {!loading && !errorKind && tab === 'money' && moneyData && (
        <div className="space-y-6">
          <ReportTiles
            tiles={moneyData.tiles}
            labelForKey={(k) => t(`tiles.${k}`)}
            vsPreviousLabel={t('tiles.vsPrevious')}
            vsLastYearLabel={t('tiles.vsLastYear')}
          />

          {moneyChartData.length > 0 && (
            <div className="rounded-xl border bg-card p-4 space-y-3">
              <h2 className="text-sm font-semibold text-foreground">{t('charts.moneyOverview')}</h2>
              <AreaChart
                data={moneyChartData}
                index="bucket"
                categories={['commission', 'platformNet']}
                colors={['primary', 'success']}
                seriesLabels={{
                  commission: t('charts.commission'),
                  platformNet: t('charts.platformNet'),
                }}
                valueFormatter={(v) => `$${v.toFixed(2)}`}
                ariaLabel={t('charts.moneyOverview')}
              />
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">{t('tables.bucket')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.commission')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    {t('tables.platformDiscount')}
                  </th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.cardFees')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    {t('tables.chargebackLosses')}
                  </th>
                  <th className="px-4 py-2.5 font-medium text-right">
                    {t('tables.chargebackFees')}
                  </th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.taxCollected')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.taxRefunded')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.payoutsSent')}</th>
                  <th className="px-4 py-2.5 font-medium text-right">{t('tables.platformNet')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {moneyData.series.map((row) => (
                  <tr key={row.bucket} className="hover:bg-muted/30">
                    <td className="px-4 py-2 font-mono text-xs">{row.bucket}</td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.commissionMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.platformDiscountMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.cardFeesMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.chargebackLossesMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.chargebackFeesMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.taxCollectedMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.taxRefundedMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.payoutsSentMinor)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatMinorMoney(row.platformNetMinor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
