import { setRequestLocale } from 'next-intl/server';
import { DigitalSalesList } from '@/features/digital/digital-sales-list';

export default async function DigitalSalesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DigitalSalesList />;
}
