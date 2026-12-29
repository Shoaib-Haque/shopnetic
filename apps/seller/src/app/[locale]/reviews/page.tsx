import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerReviewsView } from '@/features/reviews/seller-reviews-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('common.nav.reviews');

export default async function SellerReviewsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ tab?: string | string[]; question?: string | string[] }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'reviews')) redirect(`/${locale}/dashboard`);

  const { tab, question } = await searchParams;
  const openTab = typeof tab === 'string' ? tab : undefined;
  const questionId = typeof question === 'string' ? question : undefined;
  // The key: a notice opened while already on this page starts at its question.
  return (
    <SellerReviewsView
      key={`${openTab}-${questionId}`}
      locale={locale}
      openTab={openTab}
      questionId={questionId}
    />
  );
}
