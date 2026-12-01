import { BuyerPointsView } from '@/features/points/buyer-points-view';

export default async function AdminBuyerPointsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <BuyerPointsView locale={locale} />;
}
