import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import {
  reportDataEnvelopeSchema,
  sellerHealthEnvelopeSchema,
  sellerPayoutOverviewSchema,
  sellerSalesReportSchema,
  type CatalogHealthSummary,
  type ReportTile,
  type SellerHealthLevel,
} from '@shopnetic/contracts';
import { presetToRange } from '@/features/reports/format';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea, sellerCan } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { parseOrdersPage } from '@/features/orders/api';
import { DashboardView } from '@/features/shop/dashboard-view';
import { pageTitle } from '@/config/page-title';

interface DashboardPageProps {
  params: Promise<{ locale: string }>;
}

export const generateMetadata = pageTitle('common.nav.dashboard');

export default async function DashboardPage({ params }: DashboardPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/dashboard`);
  }

  if (!seller) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }

  // plan/53 SD-T46: ask only for what this person may see.
  const canOffers = canOpenArea(seller.access, 'offers');
  const canOrders = canOpenArea(seller.access, 'orders');
  const canAnalytics = sellerCan(seller.access, 'seller.analytics:read');
  const isOwner = sellerCan(seller.access, 'owner');

  let activeListingsCount = 0;
  let openOrdersCount: number | null = null;
  let catalogHealth: CatalogHealthSummary | null = null;
  let healthLevel: SellerHealthLevel | null = null;
  let payoutTermsPending = false;
  let reportTiles: ReportTile[] | null = null;
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const last30 = presetToRange('last30');
    const reportQs = new URLSearchParams({
      from: last30.from,
      to: last30.to,
      granularity: 'day',
    }).toString();

    const read = (allowed: boolean, path: string) =>
      allowed ? callSellerApi(path, { method: 'GET', accessToken: token }) : null;
    const [offersRes, healthRes, ordersRes, payoutRes, reportsRes, levelRes] = await Promise.all([
      read(canOffers, '/offers?status=active'),
      read(canAnalytics, '/analytics/catalog-health'),
      read(canOrders, '/orders?limit=1'),
      read(isOwner, '/payouts/overview'),
      read(canAnalytics, `/reports/sales?${reportQs}`),
      read(canAnalytics, '/health'),
    ]);

    if (reportsRes?.status === 200) {
      const env = reportDataEnvelopeSchema.safeParse(reportsRes.body);
      const parsed = env.success ? sellerSalesReportSchema.safeParse(env.data.data) : null;
      if (parsed?.success) {
        const wanted = new Set(['grossSales', 'paidParcels', 'units', 'refunds']);
        reportTiles = parsed.data.tiles.filter((tile) => wanted.has(tile.key));
      }
    }

    if (levelRes?.status === 200) {
      const env = sellerHealthEnvelopeSchema.safeParse(levelRes.body);
      if (env.success) healthLevel = env.data.data.level;
    }

    // plan/45 PO-T29: banner until the current payout terms are accepted.
    if (payoutRes?.status === 200 && payoutRes.body && typeof payoutRes.body === 'object') {
      const parsed = sellerPayoutOverviewSchema.safeParse(
        (payoutRes.body as { data?: unknown }).data,
      );
      if (parsed.success && parsed.data.terms) payoutTermsPending = !parsed.data.terms.accepted;
    }

    const orders = ordersRes?.status === 200 ? parseOrdersPage(ordersRes.body) : null;
    if (orders) openOrdersCount = orders.counts.to_confirm + orders.counts.to_pack;

    if (offersRes?.status === 200 && offersRes.body && typeof offersRes.body === 'object') {
      const body = offersRes.body as { data?: unknown[]; meta?: { total?: number } };
      if (typeof body.meta?.total === 'number') {
        activeListingsCount = body.meta.total;
      } else if (Array.isArray(body.data)) {
        activeListingsCount = body.data.length;
      }
    }

    if (healthRes?.status === 200 && healthRes.body && typeof healthRes.body === 'object') {
      const body = healthRes.body as { data?: CatalogHealthSummary };
      if (body.data) {
        catalogHealth = body.data;
      }
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <DashboardView
        seller={seller}
        locale={locale}
        activeListingsCount={activeListingsCount}
        openOrdersCount={openOrdersCount}
        catalogHealth={catalogHealth}
        healthLevel={healthLevel}
        payoutTermsPending={payoutTermsPending}
        reportTiles={reportTiles}
      />
    </div>
  );
}
