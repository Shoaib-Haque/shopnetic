import { setRequestLocale } from 'next-intl/server';
import { SizeChartList } from '@/features/catalog/size-charts/size-chart-list';

export default async function SizeTablesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SizeChartList />;
}
