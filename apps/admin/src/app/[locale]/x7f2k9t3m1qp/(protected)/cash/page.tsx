import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { CASH_TABS, CashView } from '@/features/cash';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

const tabSchema = z.enum(CASH_TABS);

export const generateMetadata = pageTitle('admin.nav.cash');

export default async function CashPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const [{ locale }, { view }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  // The API asks for `cash:receive` and `order:manage`; both roles have both.
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  return <CashView locale={locale} initialTab={tabSchema.catch('holders').parse(view)} />;
}
