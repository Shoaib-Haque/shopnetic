import { notFound, redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { z } from 'zod';
import { ACCESS_COOKIE } from '@/features/auth/session-cookie';
import { canSeeOrders } from '@/features/orders/access';
import { orderEnvelopeSchema } from '@/features/orders/api';
import { labelBoxes } from '@/features/orders/boxes';
import { LabelLoader } from '@/features/orders/label-view';
import { callSellerApi } from '@/features/seller-api/bridge';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

/** One of several boxes; without it every packed box gets its label. */
const boxParam = z.string().uuid().optional();

interface LabelPageProps {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ box?: string | string[] }>;
}

export const generateMetadata = pageTitle('common.pageTitles.packingLabel');

export default async function LabelPage({ params, searchParams }: LabelPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const box = boxParam.safeParse((await searchParams).box);
  if (!box.success) notFound();

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/orders/${id}/label`);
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
  // Only a packed parcel has something to stick on.
  if (parsed.success && labelBoxes(parsed.data.data, box.data).length === 0) notFound();

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <LabelLoader
        id={id}
        boxId={box.data}
        shopName={seller.shop.displayName}
        initialOrder={parsed.success ? parsed.data.data : null}
      />
    </div>
  );
}
