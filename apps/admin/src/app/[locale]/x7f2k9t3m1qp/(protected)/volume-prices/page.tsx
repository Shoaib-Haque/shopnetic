import { VolumePricesView } from '@/features/volume-prices/volume-prices-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.volumePrices');

export default async function AdminVolumePricesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <VolumePricesView locale={locale} />;
}
