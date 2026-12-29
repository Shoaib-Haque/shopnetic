import { setRequestLocale } from 'next-intl/server';
import { ValueSetList } from '@/features/catalog/value-sets/value-set-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.valueSets');

export default async function ValueSetsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ValueSetList />;
}
