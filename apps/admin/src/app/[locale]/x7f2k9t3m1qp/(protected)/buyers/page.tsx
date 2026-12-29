import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { adminBuyerListQuerySchema, buyerStatusSchema } from '@shopnetic/contracts';
import { ADMIN_BASE_PATH } from '@/config/site';
import { BuyersView } from '@/features/buyers';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

const first = (v: string | string[] | undefined): string | undefined =>
  Array.isArray(v) ? v[0] : v;

/** The API asks for `buyer:read` (plan/43 BM-D1). */
const ROLES = ['SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'];

export const generateMetadata = pageTitle('admin.nav.buyers');

export default async function BuyersPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; status?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  if (!roles.some((r) => ROLES.includes(r))) notFound();
  const q = adminBuyerListQuerySchema.shape.q.catch(undefined).parse(first(query.q));
  const status = buyerStatusSchema
    .nullable()
    .catch(null)
    .parse(first(query.status) ?? null);
  return (
    <BuyersView
      locale={locale}
      buyersPath={`/${locale}/${ADMIN_BASE_PATH}/buyers`}
      initialQ={q ?? ''}
      initialStatus={status}
    />
  );
}
