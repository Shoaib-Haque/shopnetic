import { setRequestLocale } from 'next-intl/server';
import { ProductList } from '@/features/catalog/products/product-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.products');

export default async function ProductsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ProductList />;
}
