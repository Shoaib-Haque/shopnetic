import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { BalanceView } from '@/features/balance/balance-view';

export default async function SellerBalancePage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ terms?: string | string[] }>;
}) {
  const { locale } = await params;
  const { terms } = await searchParams;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);

  return (
    <BalanceView
      locale={locale}
      initialPayouts={seller.stripePayouts ?? null}
      sellerCountry={seller.country}
      openTerms={terms === 'open'}
    />
  );
}
