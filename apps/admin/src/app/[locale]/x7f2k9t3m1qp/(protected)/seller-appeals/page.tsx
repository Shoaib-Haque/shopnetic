import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { SellerAppealsList } from '@/features/seller-health/seller-appeals-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.sellerAppeals');

/** plan/53 SD-P10: "Appeals" queue: one answer per appeal (SD-D9). */
export default async function SellerAppealsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  const permissions = staff?.permissions ?? [];
  if (!permissions.includes('seller:health:read')) notFound();
  return (
    <SellerAppealsList
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      canManage={permissions.includes('seller:health:manage')}
    />
  );
}
