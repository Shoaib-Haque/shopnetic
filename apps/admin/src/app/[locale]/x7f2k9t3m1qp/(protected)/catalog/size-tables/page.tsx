import { setRequestLocale } from 'next-intl/server';
import { SizeChartList } from '@/features/catalog/size-charts/size-chart-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.sizeCharts');

export default async function SizeTablesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SizeChartList />;
}
