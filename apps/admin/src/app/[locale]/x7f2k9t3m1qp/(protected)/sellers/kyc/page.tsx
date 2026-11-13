import { setRequestLocale } from 'next-intl/server';
import { KycQueueView } from '@/features/sellers';

export default async function KycQueuePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <KycQueueView locale={locale} />;
}
