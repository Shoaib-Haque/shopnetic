import { redirect } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { canOpenArea } from '@/features/common/access/seller-areas';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerReviewsView } from '@/features/reviews/seller-reviews-view';

export default async function SellerReviewsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const { actor, seller } = await getSellerSession();
  if (!actor) redirect(`/${locale}/login`);
  if (!seller || seller.status !== 'approved') redirect(`/${locale}`);
  if (!canOpenArea(seller.access, 'reviews')) redirect(`/${locale}/dashboard`);

  return <SellerReviewsView locale={locale} />;
}
