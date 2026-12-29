import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { SellerHealthList } from '@/features/seller-health/seller-health-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.sellerHealth');

/** plan/53 SD-P10: "Seller health" list with the ladder steps and staff actions. */
export default async function SellerHealthPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  const permissions = staff?.permissions ?? [];
  if (!permissions.includes('seller:health:read')) notFound();
  return (
    <SellerHealthList
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      canManage={permissions.includes('seller:health:manage')}
    />
  );
}
