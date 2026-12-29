import { setRequestLocale } from 'next-intl/server';
import { DigitalReviewList } from '@/features/digital/digital-review-list';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.digitalReview');

export default async function DigitalReviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DigitalReviewList />;
}
