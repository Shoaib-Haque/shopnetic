import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { isDeliveryOnly } from '@/components/layout/nav-config';
import { AdminDashboardView } from '@/features/reports/admin-dashboard-view';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';

type Props = { params: Promise<{ locale: string }> };

export default async function AdminDashboard({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const staff = await getCurrentStaff();
  const roles = staff?.roles ?? [];
  const permissions = staff?.permissions ?? [];
  if (isDeliveryOnly(roles)) redirect(`/${locale}/${ADMIN_BASE_PATH}/deliveries`);

  const canReadReports = permissions.includes('report:read');
  const canReadFinance = permissions.includes('report:finance:read');

  return (
    <AdminDashboardView
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      email={staff?.email ?? ''}
      canReadReports={canReadReports}
      canReadFinance={canReadFinance}
    />
  );
}
