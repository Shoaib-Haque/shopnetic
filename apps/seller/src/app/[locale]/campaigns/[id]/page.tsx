import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { SellerCampaignDetail } from '@/features/campaigns/seller-campaign-detail';

export default async function SellerCampaignPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  if (!z.string().uuid().safeParse(id).success) notFound();
  return <SellerCampaignDetail campaignId={id} locale={locale} />;
}
