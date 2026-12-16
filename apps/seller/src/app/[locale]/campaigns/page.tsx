import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { SellerCampaignsView } from '@/features/campaigns/seller-campaigns-view';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

export default async function SellerCampaignsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);

  return <SellerCampaignsView locale={locale} />;
}
