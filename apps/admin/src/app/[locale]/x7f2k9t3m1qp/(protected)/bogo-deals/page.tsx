import { BogoDealsView } from '@/features/bogo-deals/bogo-deals-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.bogoDeals');

export default async function AdminBogoDealsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <BogoDealsView locale={locale} />;
}
