import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerCouponsView } from '@/features/coupons/seller-coupons-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.nav.coupons');

export default async function SellerCouponsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'coupons')) redirect(`/${locale}/dashboard`);

  return <SellerCouponsView locale={locale} />;
}
