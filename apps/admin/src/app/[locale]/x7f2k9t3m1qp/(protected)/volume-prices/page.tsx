import { VolumePricesView } from '@/features/volume-prices/volume-prices-view';

export default async function AdminVolumePricesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <VolumePricesView locale={locale} />;
}
