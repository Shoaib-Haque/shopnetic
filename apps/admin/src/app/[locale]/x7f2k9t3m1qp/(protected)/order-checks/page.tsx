import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { OrderChecksView } from '@/features/fraud/order-checks-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.orderChecks');

/** plan/55 FR2: orders that wait for a decision. */
export default async function OrderChecksPage({ params }: { params: Promise<{ locale: string }> }) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  const permissions = staff?.permissions ?? [];
  if (!permissions.includes('fraud:review')) notFound();
  return (
    <OrderChecksView
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      canSuspend={permissions.includes('buyer:suspend')}
      canManage={permissions.includes('fraud:manage')}
      canOpenOrder={permissions.includes('order:manage')}
    />
  );
}
