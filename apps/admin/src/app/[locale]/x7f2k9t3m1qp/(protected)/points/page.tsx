import { BuyerPointsView } from '@/features/points/buyer-points-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.buyerPoints');

export default async function AdminBuyerPointsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <BuyerPointsView locale={locale} />;
}
