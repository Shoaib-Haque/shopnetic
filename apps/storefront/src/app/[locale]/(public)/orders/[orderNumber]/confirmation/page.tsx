import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { OrderConfirmationView } from '@/features/orders/components/order-confirmation-view';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = {
  params: Promise<{ locale: string; orderNumber: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, orderNumber } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.confirmation' });
  return {
    title: t('title', { orderNumber }),
    robots: { index: false, follow: false },
  };
}

export default async function OrderConfirmationPage({ params }: Props) {
  const { locale, orderNumber } = await params;
  setRequestLocale(locale);

  return <OrderConfirmationView locale={locale} orderNumber={orderNumber} />;
}
