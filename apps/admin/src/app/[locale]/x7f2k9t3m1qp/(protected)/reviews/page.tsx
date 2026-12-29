import { setRequestLocale } from 'next-intl/server';
import { ReviewsModerationView } from '@/features/reviews/reviews-moderation-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.customerReviews');

export default async function AdminReviewsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ReviewsModerationView locale={locale} />;
}
