import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { adminOrderListQuerySchema, orderStatusSchema } from '@shopnetic/contracts';
import { ADMIN_BASE_PATH } from '@/config/site';
import { OrdersView } from '@/features/orders';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

export const generateMetadata = pageTitle('admin.nav.orders');

export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; status?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  // The API asks for `order:manage`.
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  const q = adminOrderListQuerySchema.shape.q.catch(undefined).parse(first(query.q));
  const status = orderStatusSchema
    .nullable()
    .catch(null)
    .parse(first(query.status) ?? null);
  return (
    <OrdersView
      locale={locale}
      ordersPath={`/${locale}/${ADMIN_BASE_PATH}/orders`}
      initialQ={q ?? ''}
      initialStatus={status}
    />
  );
}
