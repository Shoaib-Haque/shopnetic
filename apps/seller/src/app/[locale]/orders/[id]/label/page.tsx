import { notFound, redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canSeeOrders } from '@/features/orders/access';
import { orderEnvelopeSchema } from '@/features/orders/api';
import { LabelLoader } from '@/features/orders/label-view';
import { callSellerApi } from '@/features/seller-api/bridge';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

interface LabelPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export default async function LabelPage({ params }: LabelPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/orders/${id}/label`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);

  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  const res = token
    ? await callSellerApi(`/orders/${encodeURIComponent(id)}`, {
        method: 'GET',
        accessToken: token,
      })
    : null;
  if (res?.status === 404) notFound();
  const parsed = orderEnvelopeSchema.safeParse(res?.body);
  // Only a packed parcel has something to stick on.
  if (parsed.success && parsed.data.data.status !== 'packed') notFound();

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <LabelLoader
        id={id}
        shopName={seller.shop.displayName}
        initialOrder={parsed.success ? parsed.data.data : null}
      />
    </div>
  );
}
