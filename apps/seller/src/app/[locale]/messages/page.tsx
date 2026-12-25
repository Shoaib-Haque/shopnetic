import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { canSeeOrders } from '@/features/orders/access';
import { SellerMessagesView } from '@/features/messaging/seller-messages-view';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ threadId?: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'messaging' });
  return { title: `${t('title')} — Shopnetic Seller` };
}

export default async function SellerMessagesPage({ params, searchParams }: PageProps) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login?returnTo=/${locale}/messages`);
  if (!seller || !seller.shop) redirect(`/${locale}/onboarding`);
  if (!canSeeOrders(seller.status)) redirect(`/${locale}/onboarding/status`);
  if (!canOpenArea(seller.access, 'messages')) redirect(`/${locale}/dashboard`);

  const { threadId } = await searchParams;
  return <SellerMessagesView locale={locale} initialThreadId={threadId} />;
}
