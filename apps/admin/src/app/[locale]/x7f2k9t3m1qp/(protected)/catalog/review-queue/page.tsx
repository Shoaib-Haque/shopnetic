import { setRequestLocale } from 'next-intl/server';
import { ReviewQueueList } from '@/features/catalog/review-queue/review-queue-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.reviewQueue');

export default async function ReviewQueuePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ReviewQueueList />;
}
