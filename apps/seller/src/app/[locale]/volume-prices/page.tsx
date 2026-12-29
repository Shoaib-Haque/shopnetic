import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerVolumePricesView } from '@/features/volume-prices/seller-volume-prices-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.nav.volumePrices');

export default async function SellerVolumePricesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/volume-prices`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'volumePrices')) redirect(`/${locale}/dashboard`);

  return <SellerVolumePricesView locale={locale} />;
}
