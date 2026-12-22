import { setRequestLocale } from 'next-intl/server';
import { DigitalReviewList } from '@/features/digital/digital-review-list';

export default async function DigitalReviewPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DigitalReviewList />;
}
