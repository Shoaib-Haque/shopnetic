import { setRequestLocale } from 'next-intl/server';
import { SellerSpendTiersView } from '@/features/spend-tiers/seller-spend-tiers-view';

export default async function SellerSpendTiersPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <SellerSpendTiersView locale={locale} />;
}
