import { setRequestLocale } from 'next-intl/server';
import { KycQueueView } from '@/features/sellers';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.kycQueue');

export default async function KycQueuePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <KycQueueView locale={locale} />;
}
