import { setRequestLocale } from 'next-intl/server';
import { SellerBogoDealsView } from '@/features/bogo-deals/seller-bogo-deals-view';

export default async function SellerBogoDealsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SellerBogoDealsView locale={locale} />;
}
