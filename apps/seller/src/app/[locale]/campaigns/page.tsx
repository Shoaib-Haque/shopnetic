import { setRequestLocale } from 'next-intl/server';
import { SellerCampaignsView } from '@/features/campaigns/seller-campaigns-view';

export default async function SellerCampaignsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SellerCampaignsView locale={locale} />;
}
