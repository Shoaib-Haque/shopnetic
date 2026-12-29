import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { ADMIN_BASE_PATH } from '@/config/site';
import { CampaignDetailView } from '@/features/campaigns/campaign-detail-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.pageTitles.campaign');

export default async function AdminCampaignPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const [{ locale, id }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  if (!staff?.permissions?.includes('campaign:manage')) notFound();
  if (!z.string().uuid().safeParse(id).success) notFound();
  return (
    <CampaignDetailView
      campaignId={id}
      locale={locale}
      listPath={`/${locale}/${ADMIN_BASE_PATH}/campaigns`}
    />
  );
}
