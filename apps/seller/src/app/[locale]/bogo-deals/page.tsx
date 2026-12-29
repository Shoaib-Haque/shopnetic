import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerBogoDealsView } from '@/features/bogo-deals/seller-bogo-deals-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.nav.bogoDeals');

export default async function SellerBogoDealsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/bogo-deals`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'bogoDeals')) redirect(`/${locale}/dashboard`);

  return <SellerBogoDealsView locale={locale} />;
}
