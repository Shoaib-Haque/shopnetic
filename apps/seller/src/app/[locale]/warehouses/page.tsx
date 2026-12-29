import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import type { Warehouse } from '@shopnetic/contracts';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { callSellerApi } from '@/features/seller-api/bridge';
import { WarehouseList } from '@/features/warehouses/warehouse-list';
import { pageTitle } from '@/config/page-title';

interface WarehousesPageProps {
  params: Promise<{ locale: string }>;
}

export const generateMetadata = pageTitle('common.nav.warehouses');

export default async function WarehousesPage({ params }: WarehousesPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();

  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/warehouses`);
  }

  if (!seller || !seller.shop) {
    redirect(`/${locale}/onboarding`);
  }

  if (seller.status !== 'approved') {
    redirect(`/${locale}/onboarding/status`);
  }
  if (!canOpenArea(seller.access, 'warehouses')) redirect(`/${locale}/dashboard`);

  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value ?? '';
  let initialWarehouses: Warehouse[] = [];

  if (token) {
    const res = await callSellerApi('/warehouses', {
      method: 'GET',
      accessToken: token,
    });
    if (res.status === 200 && res.body && typeof res.body === 'object' && 'data' in res.body) {
      initialWarehouses = res.body.data as Warehouse[];
    }
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <WarehouseList initialWarehouses={initialWarehouses} locale={locale} />
    </div>
  );
}
