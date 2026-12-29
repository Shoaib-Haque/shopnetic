import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { sellerOrderSettingsSchema, sellerOrdersListQuerySchema } from '@shopnetic/contracts';
import { z } from 'zod';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canSeeOrders } from '@/features/orders/access';
import { parseOrdersPage } from '@/features/orders/api';
import { OrdersView } from '@/features/orders/orders-view';
import { callSellerApi } from '@/features/seller-api/bridge';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

interface OrdersPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string | string[]; q?: string | string[] }>;
}

const settingsSchema = z.object({ data: sellerOrderSettingsSchema });

export const generateMetadata = pageTitle('common.nav.orders');

export default async function OrdersPage({ params, searchParams }: OrdersPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/orders`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);
  if (!canOpenArea(seller.access, 'orders')) redirect(`/${locale}/dashboard`);

  const { tab, q } = await searchParams;
  const parsed = sellerOrdersListQuerySchema.safeParse({ tab, q });
  const query = parsed.success ? parsed.data : sellerOrdersListQuerySchema.parse({});

  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const search = new URLSearchParams({ tab: query.tab, ...(query.q ? { q: query.q } : {}) });
  const [list, settings] = token
    ? await Promise.all([
        callSellerApi(`/orders?${search}`, { method: 'GET', accessToken: token }),
        callSellerApi('/order-settings', { method: 'GET', accessToken: token }),
      ])
    : [null, null];
  const settingsParsed = settingsSchema.safeParse(settings?.body);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <OrdersView
        locale={locale}
        initialTab={query.tab}
        initialQuery={query.q ?? ''}
        initialPage={list?.status === 200 ? parseOrdersPage(list.body) : null}
        autoAcceptOrders={settingsParsed.success ? settingsParsed.data.data.autoAcceptOrders : null}
      />
    </div>
  );
}
