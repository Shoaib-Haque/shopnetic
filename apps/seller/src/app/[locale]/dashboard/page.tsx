import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { CatalogHealthSummary } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { parseOrdersPage } from '@/features/orders/api';
import { DashboardView } from '@/features/shop/dashboard-view';

interface DashboardPageProps {
  params: Promise<{ locale: string }>;
}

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

  let activeListingsCount = 0;
  let openOrdersCount: number | null = null;
  let catalogHealth: CatalogHealthSummary | null = null;
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  if (token) {
    const [offersRes, healthRes, ordersRes] = await Promise.all([
      callSellerApi('/offers?status=active', {
        method: 'GET',
        accessToken: token,
      }),
      callSellerApi('/analytics/catalog-health', {
        method: 'GET',
        accessToken: token,
      }),
      callSellerApi('/orders?limit=1', { method: 'GET', accessToken: token }),
    ]);

    const orders = ordersRes.status === 200 ? parseOrdersPage(ordersRes.body) : null;
    if (orders) openOrdersCount = orders.counts.to_confirm + orders.counts.to_pack;

    if (offersRes.status === 200 && offersRes.body && typeof offersRes.body === 'object') {
      const body = offersRes.body as { data?: unknown[]; meta?: { total?: number } };
      if (typeof body.meta?.total === 'number') {
        activeListingsCount = body.meta.total;
      } else if (Array.isArray(body.data)) {
        activeListingsCount = body.data.length;
      }
    }

    if (healthRes.status === 200 && healthRes.body && typeof healthRes.body === 'object') {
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
      />
    </div>
  );
}
