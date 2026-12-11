import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ReturnDetailView } from '@/features/returns/return-detail-view';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; returnNumber: string }>;
};

export async function generateMetadata({ params }: PageProps) {
  const { locale, returnNumber } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.returns' });
  return {
    title: t('detailTitle', { number: returnNumber }),
    robots: { index: false, follow: false },
  };
}

export default async function ReturnDetailPage({ params }: PageProps) {
  const { locale, returnNumber } = await params;
  setRequestLocale(locale);
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <ReturnDetailView locale={locale} returnNumber={returnNumber} />
    </main>
  );
}
