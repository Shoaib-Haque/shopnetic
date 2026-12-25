import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { canSeeOrders } from '@/features/orders/access';
import { SellerReturnsView } from '@/features/returns/seller-returns-view';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ return?: string | string[] }>;
};

export async function generateMetadata({ params }: Pick<PageProps, 'params'>): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'returns' });
  return { title: `${t('title')} — Shopnetic Seller` };
}

export default async function SellerReturnsPage({ params, searchParams }: PageProps) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);

  // Same gate as Orders: signed in, has a shop, and allowed to see orders.
  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/returns`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);
  if (!canOpenArea(seller.access, 'returns')) redirect(`/${locale}/dashboard`);

  // `?return=RT-…` opens that return (the links in Messages, plan/48 MS-D12).
  const openReturn = typeof query.return === 'string' ? query.return : undefined;
  return <SellerReturnsView locale={locale} {...(openReturn ? { openReturn } : {})} />;
}
