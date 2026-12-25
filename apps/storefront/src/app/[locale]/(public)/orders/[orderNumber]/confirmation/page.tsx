import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { OrderConfirmationView } from '@/features/orders/components/order-confirmation-view';
import { isAislesEnabled } from '@/features/redesign/switch';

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
  const aisles = await isAislesEnabled();

  if (aisles) {
    return (
      <main>
        <section className="a-home bg-[var(--a)] px-[var(--gut)] py-14 text-[var(--on)]">
          <p className="text-xs font-bold uppercase tracking-[0.06em] opacity-80">
            Order confirmed
          </p>
          <h1 className="aisle-heading mt-3 max-w-[14ch] text-[clamp(2.6rem,6vw,5.2rem)]">
            Thank you for your order
          </h1>
          <p className="mt-3 text-base font-semibold tabular-nums">Order #{orderNumber}</p>
        </section>
        <OrderConfirmationView locale={locale} orderNumber={orderNumber} />
      </main>
    );
  }

  return <OrderConfirmationView locale={locale} orderNumber={orderNumber} />;
}
