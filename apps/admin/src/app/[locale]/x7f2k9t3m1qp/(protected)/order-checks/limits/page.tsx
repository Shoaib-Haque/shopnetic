import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { LimitsView } from '@/features/fraud/limits-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.pageTitles.orderCheckLimits');

/** plan/55 FR2 (FR-D4): Admin and Super Admin only. */
export default async function FraudLimitsPage({ params }: { params: Promise<{ locale: string }> }) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  if (!staff?.permissions?.includes('fraud:manage')) notFound();
  return <LimitsView locale={locale} basePath={ADMIN_BASE_PATH} />;
}
