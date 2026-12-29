import { setRequestLocale } from 'next-intl/server';
import { SellerList } from '@/features/sellers';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.sellers');

export default async function SellersPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SellerList locale={locale} />;
}
