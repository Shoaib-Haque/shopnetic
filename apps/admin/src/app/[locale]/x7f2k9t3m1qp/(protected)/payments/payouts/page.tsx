import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { PayoutsView } from '@/features/payouts/payouts-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

const sellerParam = z.string().uuid().catch('');

export const generateMetadata = pageTitle('admin.nav.payouts');

export default async function AdminPayoutsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ seller?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  // The API asks for `payout:read` (Admin, Super Admin).
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  const raw = Array.isArray(query.seller) ? query.seller[0] : query.seller;
  const seller = sellerParam.parse(raw ?? '');
  return <PayoutsView locale={locale} initialSellerId={seller || null} />;
}
