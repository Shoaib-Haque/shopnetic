'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  isStripeConnectUnsupportedCountry,
  type CatalogHealthSummary,
  type ReportTile,
  type SellerHealthLevel,
  type SellerWithShop,
} from '@shopnetic/contracts';
import { HEALTH_LEVEL_TONE } from '@/features/health/health-view';
import { ReportTiles } from '@/features/reports/report-tiles';
import { StatusBadge, buttonVariants } from '@shopnetic/ui';
import {
  Store,
  Settings,
  Package,
  ShoppingBag,
  Palmtree,
  ExternalLink,
  Building2,
  Trophy,
  CheckCircle2,
  Boxes,
  ShieldCheck,
} from 'lucide-react';

import { useCanOpenArea, useSellerCan } from '@/features/common/access/seller-access-provider';
import { visibleSellerNav } from '@/features/common/shell/nav-config';

interface DashboardViewProps {
  seller: SellerWithShop;
  locale: string;
  activeListingsCount?: number;
  /** Orders to confirm or to pack; null when it could not be read. */
  openOrdersCount?: number | null;
  catalogHealth?: CatalogHealthSummary | null;
  /** Level of the Account health page; null when it could not be read. */
  healthLevel?: SellerHealthLevel | null;
  /** The current payout terms are not accepted yet (plan/45 PO-T29). */
  payoutTermsPending?: boolean;
  /** Last 30 days report tiles (plan/30 RP2). */
  reportTiles?: ReportTile[] | null;
}

export function DashboardView({
  seller,
  locale,
  activeListingsCount,
  openOrdersCount,
  catalogHealth,
  healthLevel = null,
  payoutTermsPending = false,
  reportTiles = null,
}: DashboardViewProps) {
  const t = useTranslations('shop');
  const tReports = useTranslations('reports');
  const tAddr = useTranslations('businessAddress');
  const tHealth = useTranslations('health');
  const tCommon = useTranslations('common');
  const tTeam = useTranslations('team');
  const can = useSellerCan();
  const canOpenArea = useCanOpenArea();
  const isOwner = can('owner');
  const canAnalytics = can('seller.analytics:read');
  const shop = seller.shop;

  const isVacationActive =
    shop?.vacationUntil && new Date(shop.vacationUntil).getTime() > Date.now();

  const vacationFormatted = shop?.vacationUntil
    ? new Date(shop.vacationUntil).toLocaleDateString(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  return (
    <div className="space-y-8" data-testid="seller-dashboard">
      {/* Top Welcome Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b pb-6">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {shop?.displayName ?? seller.legalName}
            </h1>
            <StatusBadge tone="success">{t('statusApproved')}</StatusBadge>
          </div>
          <p className="text-sm text-muted-foreground">
            {t('sellerId')}: <span className="font-mono text-xs">{seller.id}</span> •{' '}
            {t('shopSlug')}: <span className="font-mono text-xs">{shop?.slug}</span>
          </p>
          {seller.access && seller.access.role !== 'owner' ? (
            <p className="text-sm text-muted-foreground" data-testid="dashboard-member-role">
              {tTeam('yourRole', { role: tTeam(`roles.${seller.access.role}`) })}
            </p>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          {canOpenArea('shop') ? (
            <Link
              href={`/${locale}/settings/shop`}
              data-testid="link-shop-settings"
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              <Settings className="h-4 w-4 mr-2" />
              <span>{t('shopSettings')}</span>
            </Link>
          ) : null}
        </div>
      </div>

      {/* Vacation Mode Banner if active */}
      {isVacationActive && (
        <div
          role="status"
          data-testid="vacation-mode-banner"
          className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-4 text-sky-950 dark:text-sky-200"
        >
          <div className="flex items-center gap-3">
            <Palmtree className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0" />
            <div className="text-sm">
              <span className="font-semibold">{t('vacationBannerTitle')}</span>{' '}
              <span>{t('vacationBannerBody', { date: vacationFormatted ?? '' })}</span>
            </div>
          </div>
        </div>
      )}

      {/* Stripe payouts setup banner until ready (hidden when Stripe is disabled / fake or country is unsupported) */}
      {seller.stripePayouts &&
        seller.stripePayouts.status !== 'ready' &&
        !isStripeConnectUnsupportedCountry(seller.country) && (
          <div
            role="status"
            data-testid="stripe-payouts-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-200"
          >
            <p className="text-sm font-medium">{t('payoutsBannerBody')}</p>
            <Link
              href={`/${locale}/balance`}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {t('payoutsBannerCta')}
            </Link>
          </div>
        )}

      {payoutTermsPending ? (
        <div
          role="status"
          data-testid="payout-terms-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-200"
        >
          <p className="text-sm font-medium">{t('payoutTermsBannerBody')}</p>
          <Link
            href={`/${locale}/balance?terms=open`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('payoutTermsBannerCta')}
          </Link>
        </div>
      ) : null}

      {/* plan/46 INV-T4: invoices use the default warehouse until the business address is set */}
      {!seller.businessAddress && can('shop:manage') ? (
        <div
          role="status"
          data-testid="business-address-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-amber-950 dark:text-amber-200"
        >
          <p className="text-sm font-medium">{tAddr('bannerBody')}</p>
          <Link
            href={`/${locale}/settings/shop#business-address`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {tAddr('bannerCta')}
          </Link>
        </div>
      ) : null}

      {/* Stats Overview */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {canOpenArea('orders') ? (
          <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
              <span>{t('metricOrders')}</span>
              <ShoppingBag className="h-4 w-4 text-primary" />
            </div>
            <div className="text-2xl font-bold text-foreground">{openOrdersCount ?? '—'}</div>
            <p className="text-xs text-muted-foreground">{t('metricOrdersHint')}</p>
          </div>
        ) : null}

        {canOpenArea('offers') ? (
          <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
            <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
              <span>{t('metricListings')}</span>
              <Package className="h-4 w-4 text-primary" />
            </div>
            <div className="text-2xl font-bold text-foreground">{activeListingsCount ?? 0}</div>
            <p className="text-xs text-muted-foreground">{t('metricListingsHint')}</p>
          </div>
        ) : null}

        {canAnalytics ? (
          <Link
            href={`/${locale}/health`}
            data-testid="dashboard-standing"
            className="block space-y-2 rounded-xl border bg-card p-5 shadow-sm hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
              <span>{t('metricStanding')}</span>
              <Store className="h-4 w-4 text-primary" />
            </div>
            {healthLevel ? (
              <StatusBadge tone={HEALTH_LEVEL_TONE[healthLevel]}>
                {tHealth(`level.${healthLevel}`)}
              </StatusBadge>
            ) : (
              <div className="text-2xl font-bold text-foreground">—</div>
            )}
            <p className="text-xs text-muted-foreground">{t('metricStandingHint')}</p>
          </Link>
        ) : null}

        {can(['seller:messages:reply', 'seller.analytics:read']) ? (
          <div
            className="rounded-xl border bg-card p-5 shadow-sm space-y-2"
            data-testid="dashboard-reply-speed-card"
          >
            <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
              <span>{t('metricReplySpeed')}</span>
            </div>
            <div className="text-base font-semibold text-foreground">
              {seller.replyBucket
                ? t(`replyBuckets.${seller.replyBucket}`)
                : t('replyBucketNotEnough')}
            </div>
          </div>
        ) : null}
      </div>

      {/* Last 30 Days Sales Snapshot (plan/30 RP2) */}
      {reportTiles && reportTiles.length > 0 ? (
        <div className="space-y-3" data-testid="dashboard-reports-section">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold tracking-tight">{tReports('dashboard.title')}</h2>
            <Link
              href={`/${locale}/reports`}
              data-testid="dashboard-reports-link"
              className="text-sm font-medium text-primary hover:underline"
            >
              {tReports('dashboard.viewAll')}
            </Link>
          </div>
          <ReportTiles
            tiles={reportTiles}
            locale={locale}
            columnsClass="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4"
            tileHref={`/${locale}/reports`}
          />
        </div>
      ) : null}

      {/* Catalog Health & Buy Box Standing (Phase 2b) */}
      {catalogHealth && (
        <div className="space-y-4" data-testid="catalog-health-section">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{t('healthTitle')}</h2>
            <p className="text-xs text-muted-foreground">{t('healthSubtitle')}</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Buy Box Standing */}
            <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
                <span>{t('buyboxWinRate')}</span>
                <Trophy className="h-4 w-4 text-amber-500" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {catalogHealth.buybox.winRatePct}%
              </div>
              <p className="text-xs text-muted-foreground">
                {t('buyboxHint', {
                  winning: catalogHealth.buybox.winningCount,
                  eligible: catalogHealth.buybox.totalEligible,
                })}
              </p>
            </div>

            {/* Listing Completeness */}
            <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
                <span>{t('listingCompleteness')}</span>
                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {catalogHealth.listingCompleteness.completenessScorePct}%
              </div>
              <p className="text-xs text-muted-foreground">
                {t('completenessHint', {
                  score: catalogHealth.listingCompleteness.completenessScorePct,
                  missingMedia: catalogHealth.listingCompleteness.missingMediaCount,
                })}
              </p>
              {catalogHealth.listingCompleteness.missingWeightCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('missingWeightHint', {
                    count: catalogHealth.listingCompleteness.missingWeightCount,
                  })}
                </p>
              )}
            </div>

            {/* Stock Health */}
            <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
              <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
                <span>{t('stockHealth')}</span>
                <Boxes className="h-4 w-4 text-primary" />
              </div>
              <div className="text-2xl font-bold text-foreground">
                {catalogHealth.stock.totalAvailable}
              </div>
              <p className="text-xs text-muted-foreground">
                {t('stockHint', {
                  available: catalogHealth.stock.totalAvailable,
                  lowStock: catalogHealth.stock.lowStockCount,
                })}
              </p>
            </div>

            {/* KYC & Identity Status */}
            {isOwner ? (
              <div className="rounded-xl border bg-card p-5 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-muted-foreground text-sm font-medium">
                  <span>{t('kycTitle')}</span>
                  <ShieldCheck className="h-4 w-4 text-primary" />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <StatusBadge
                    tone={
                      catalogHealth.accountSignals.kycStatus === 'verified'
                        ? 'success'
                        : catalogHealth.accountSignals.kycStatus === 'pending'
                          ? 'warning'
                          : catalogHealth.accountSignals.kycStatus === 'rejected_resubmit_needed'
                            ? 'danger'
                            : 'neutral'
                    }
                  >
                    {catalogHealth.accountSignals.kycStatus === 'verified'
                      ? t('kycVerified')
                      : catalogHealth.accountSignals.kycStatus === 'pending'
                        ? t('kycPending')
                        : catalogHealth.accountSignals.kycStatus === 'rejected_resubmit_needed'
                          ? t('kycRejected')
                          : t('kycUnsubmitted')}
                  </StatusBadge>
                </div>
                <p className="text-xs text-muted-foreground">
                  Account Age: {catalogHealth.accountSignals.accountAgeDays} days
                </p>
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Quick Launchpad */}
      <div className="rounded-xl border bg-card p-6 shadow-sm space-y-4">
        <h2 className="text-lg font-semibold tracking-tight">{t('quickActionsTitle')}</h2>
        {isOwner ? (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Link
              href={`/${locale}/offers`}
              className="group block rounded-lg border p-4 hover:border-primary/50 hover:bg-muted/30 transition-all"
            >
              <div className="flex items-center justify-between font-medium text-foreground group-hover:text-primary">
                <span className="flex items-center gap-2">
                  <Package className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                  {t('catalogOffers')}
                </span>
                <ExternalLink className="h-4 w-4 opacity-50 group-hover:opacity-100" />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t('catalogOffersDesc')}</p>
            </Link>

            <Link
              href={`/${locale}/warehouses`}
              className="group block rounded-lg border p-4 hover:border-primary/50 hover:bg-muted/30 transition-all"
            >
              <div className="flex items-center justify-between font-medium text-foreground group-hover:text-primary">
                <span className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                  Warehouses
                </span>
                <ExternalLink className="h-4 w-4 opacity-50 group-hover:opacity-100" />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Manage locations & stock dispatch
              </p>
            </Link>

            <Link
              href={`/${locale}/settings/shop`}
              className="group block rounded-lg border p-4 hover:border-primary/50 hover:bg-muted/30 transition-all"
            >
              <div className="flex items-center justify-between font-medium text-foreground group-hover:text-primary">
                <span className="flex items-center gap-2">
                  <Settings className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                  {t('manageShopProfile')}
                </span>
                <ExternalLink className="h-4 w-4 opacity-50 group-hover:opacity-100" />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t('manageShopProfileDesc')}</p>
            </Link>

            <Link
              href={`/${locale}/orders`}
              className="block rounded-lg border p-4 hover:bg-muted/50 transition-colors"
            >
              <div className="font-medium text-foreground flex items-center gap-2">
                <ShoppingBag className="h-4 w-4 text-primary" />
                <span>{t('orderFulfillment')}</span>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{t('orderFulfillmentDesc')}</p>
            </Link>
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {visibleSellerNav({ isApproved: true, showOrders: true, member: seller.access })
              .flatMap((section) => section.items)
              .filter((item) => item.key !== 'dashboard')
              .map(({ key, path, icon: Icon }) => (
                <li key={key}>
                  <Link
                    href={`/${locale}${path}`}
                    className="flex min-h-11 items-center gap-2 rounded-lg border p-3 text-sm font-medium text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  >
                    <Icon className="h-4 w-4 text-muted-foreground" aria-hidden />
                    {tCommon(`nav.${key}`)}
                  </Link>
                </li>
              ))}
          </ul>
        )}
      </div>
    </div>
  );
}
