import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { CampaignsView } from '@/features/campaigns/campaigns-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';

export default async function AdminCampaignsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  if (!staff?.permissions?.includes('campaign:manage')) notFound();
  return <CampaignsView locale={locale} path={`/${locale}/${ADMIN_BASE_PATH}/campaigns`} />;
}
