import { setRequestLocale } from 'next-intl/server';
import { ShippingView } from '@/features/shipping/shipping-view';

export default async function ShippingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ShippingView locale={locale} />;
}
