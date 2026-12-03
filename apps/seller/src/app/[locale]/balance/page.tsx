import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { BalanceView } from '@/features/balance/balance-view';

export default async function SellerBalancePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);

  return (
    <BalanceView
      locale={locale}
      initialPayouts={seller.stripePayouts ?? null}
      sellerCountry={seller.country}
    />
  );
}
