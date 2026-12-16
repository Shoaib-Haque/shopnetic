import { notFound, redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { SellerCampaignDetail } from '@/features/campaigns/seller-campaign-detail';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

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

  return <SellerCampaignDetail campaignId={id} locale={locale} />;
}
