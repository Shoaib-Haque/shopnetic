import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { LabelsView } from '@/features/carrier-labels/labels-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.carrierLabels');

/** plan/50 SH-T55: Operations → Carrier labels (`shipping:labels:read`). */
export default async function AdminCarrierLabelsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  const permissions = staff?.permissions ?? [];
  if (!permissions.includes('shipping:labels:read')) notFound();
  return (
    <LabelsView
      locale={locale}
      root={`/${locale}/${ADMIN_BASE_PATH}`}
      canManage={permissions.includes('shipping:manage')}
    />
  );
}
