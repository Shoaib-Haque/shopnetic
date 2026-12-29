import { setRequestLocale } from 'next-intl/server';
import { BrandList } from '@/features/catalog/brands/brand-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.brands');

export default async function BrandsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <BrandList />;
}
