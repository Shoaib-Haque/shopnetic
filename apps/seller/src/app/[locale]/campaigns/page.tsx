import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { SellerCampaignsView } from '@/features/campaigns/seller-campaigns-view';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.nav.campaigns');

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
  if (!canOpenArea(seller.access, 'campaigns')) redirect(`/${locale}/dashboard`);

  return <SellerCampaignsView locale={locale} />;
}
