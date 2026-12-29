import { notFound, redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { SellerCampaignDetail } from '@/features/campaigns/seller-campaign-detail';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.pageTitles.campaign');

export default async function SellerCampaignPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!z.string().uuid().safeParse(id).success) notFound();

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'campaigns')) redirect(`/${locale}/dashboard`);

  return <SellerCampaignDetail campaignId={id} locale={locale} />;
}
