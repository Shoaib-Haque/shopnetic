import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { ADMIN_BASE_PATH } from '@/config/site';
import { OrderDetailView } from '@/features/orders';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.pageTitles.order');

export default async function OrderPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const staff = await getCurrentStaff();
  const roles = staff?.roles ?? [];
  // The API asks for `order:manage`.
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  if (!z.string().uuid().safeParse(id).success) notFound();
  return (
    <OrderDetailView
      locale={locale}
      orderId={id}
      ordersPath={`/${locale}/${ADMIN_BASE_PATH}/orders`}
      canManageShipping={(staff?.permissions ?? []).includes('shipping:manage')}
    />
  );
}
