import { notFound, redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canSeeOrders } from '@/features/orders/access';
import { orderEnvelopeSchema } from '@/features/orders/api';
import { OrderLoader } from '@/features/orders/order-loader';
import { callSellerApi } from '@/features/seller-api/bridge';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

interface OrderPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export const generateMetadata = pageTitle('common.pageTitles.order');

export default async function OrderPage({ params }: OrderPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/orders/${id}`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);
  if (!canOpenArea(seller.access, 'orders')) redirect(`/${locale}/dashboard`);

  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const res = token
    ? await callSellerApi(`/orders/${encodeURIComponent(id)}`, {
        method: 'GET',
        accessToken: token,
      })
    : null;
  if (res?.status === 404) notFound();
  const parsed = orderEnvelopeSchema.safeParse(res?.body);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <OrderLoader
        id={id}
        locale={locale}
        initialOrder={parsed.success ? parsed.data.data : null}
      />
    </div>
  );
}
