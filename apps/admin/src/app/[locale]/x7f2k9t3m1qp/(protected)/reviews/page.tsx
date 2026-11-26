import { setRequestLocale } from 'next-intl/server';
import { ReviewsModerationView } from '@/features/reviews/reviews-moderation-view';

export default async function AdminReviewsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ReviewsModerationView locale={locale} />;
}
