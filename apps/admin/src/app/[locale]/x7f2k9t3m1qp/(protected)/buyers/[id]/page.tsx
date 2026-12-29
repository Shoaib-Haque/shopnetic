import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { ADMIN_BASE_PATH } from '@/config/site';
import { BuyerDetailView } from '@/features/buyers';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

/** The API asks for `buyer:read` (plan/43 BM-D1). */
const ROLES = ['SERVICE_ADMIN', 'ADMIN', 'SUPER_ADMIN'];

export const generateMetadata = pageTitle('admin.pageTitles.buyer');

export default async function BuyerPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  if (!roles.some((r) => ROLES.includes(r))) notFound();
  if (!z.string().uuid().safeParse(id).success) notFound();
  // Orders and Buyer points need `order:manage` / `buyer:manage`: Admin and Super Admin.
  const admin = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
  const base = `/${locale}/${ADMIN_BASE_PATH}`;
  return (
    <BuyerDetailView
      locale={locale}
      buyerId={id}
      buyersPath={`${base}/buyers`}
      ordersPath={admin ? `${base}/orders` : null}
      pointsPath={admin ? `${base}/points` : null}
      cashoutsPath={admin ? `${base}/payments/wallet-cashouts` : null}
    />
  );
}
