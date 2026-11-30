import { SpendTiersView } from '@/features/spend-tiers/spend-tiers-view';

export default async function AdminSpendTiersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <SpendTiersView locale={locale} />;
}
