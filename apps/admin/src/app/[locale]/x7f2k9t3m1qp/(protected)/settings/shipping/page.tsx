import { setRequestLocale } from 'next-intl/server';
import { ShippingView } from '@/features/shipping/shipping-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.shippingPrice');

export default async function ShippingPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ShippingView locale={locale} />;
}
