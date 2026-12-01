import { setRequestLocale } from 'next-intl/server';
import { SellerVolumePricesView } from '@/features/volume-prices/seller-volume-prices-view';

export default async function SellerVolumePricesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SellerVolumePricesView locale={locale} />;
}
