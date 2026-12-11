import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { canSeeOrders } from '@/features/orders/access';
import { SellerReturnsView } from '@/features/returns/seller-returns-view';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'returns' });
  return { title: `${t('title')} — Shopnetic Seller` };
}

export default async function SellerReturnsPage({ params }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  // Same gate as Orders: signed in, has a shop, and allowed to see orders.
  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/returns`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);

  return <SellerReturnsView locale={locale} />;
}
