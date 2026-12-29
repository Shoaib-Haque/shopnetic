import { SpendTiersView } from '@/features/spend-tiers/spend-tiers-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.spendTiers');

export default async function AdminSpendTiersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return <SpendTiersView locale={locale} />;
}
