import { setRequestLocale } from 'next-intl/server';
import { ShippingPriceForm } from '@/features/shipping-price';

export default async function ShippingPricePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ShippingPriceForm locale={locale} />;
}
