import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { WalletCashoutsView } from '@/features/wallet/wallet-cashouts-view';

/** plan/47 RT4: Payments → Wallet cash-outs (`wallet:manage`). */
export default async function AdminWalletCashoutsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <WalletCashoutsView locale={locale} root={`/${locale}/${ADMIN_BASE_PATH}`} />;
}
