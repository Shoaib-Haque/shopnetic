import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { AdminReportsView } from '@/features/reports/admin-reports-view';
import type { AdminReportTab } from '@/features/reports/reports-api';

const VALID_TABS: readonly AdminReportTab[] = [
  'sales',
  'sellers',
  'categories',
  'products',
  'operations',
  'money',
];

function parseTab(raw: string | undefined): AdminReportTab {
  return VALID_TABS.find((t) => t === raw) ?? 'sales';
}

export default async function AdminReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string; sellerId?: string; categoryId?: string }>;
}) {
  const [{ locale }, sp, staff] = await Promise.all([params, searchParams, getCurrentStaff()]);
  setRequestLocale(locale);

  const roles = staff?.roles ?? [];
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) {
    notFound();
  }

  return (
    <AdminReportsView
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      canReadFinance={roles.includes('ADMIN') || roles.includes('SUPER_ADMIN')}
      initialTab={parseTab(sp.tab)}
      initialSellerId={sp.sellerId}
      initialCategoryId={sp.categoryId}
    />
  );
}
