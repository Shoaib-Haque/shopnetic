import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ReturnRequestLoader } from '@/features/returns/return-request-form';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string; orderNumber: string; subOrderId: string }>;
};

export async function generateMetadata({ params }: PageProps) {
  const { locale, orderNumber } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.returns' });
  return {
    title: `${t('formTitle')} — #${orderNumber}`,
    robots: { index: false, follow: false },
  };
}

export default async function ReturnRequestPage({ params }: PageProps) {
  const { locale, orderNumber, subOrderId } = await params;
  setRequestLocale(locale);
  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <ReturnRequestLoader locale={locale} orderNumber={orderNumber} subOrderId={subOrderId} />
    </main>
  );
}
