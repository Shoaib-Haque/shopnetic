import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { OrderDetailView } from '@/features/orders/components/order-detail-view';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = {
  params: Promise<{ locale: string; orderNumber: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, orderNumber } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.detail' });
  return {
    title: t('metaTitle', { orderNumber }),
    robots: { index: false, follow: false },
  };
}

export default async function AccountOrderDetailPage({ params }: Props) {
  const { locale, orderNumber } = await params;
  setRequestLocale(locale);

  return <OrderDetailView locale={locale} orderNumber={orderNumber} />;
}
