import { setRequestLocale } from 'next-intl/server';
import { DigitalSalesList } from '@/features/digital/digital-sales-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.digitalSales');

export default async function DigitalSalesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DigitalSalesList />;
}
