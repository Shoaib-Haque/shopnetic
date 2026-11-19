import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { CheckoutView } from '@/features/checkout/components/checkout-view';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'checkout' });
  return {
    title: `${t('title')} | Shopnetic`,
    robots: { index: false, follow: false },
  };
}

export default async function CheckoutPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <main className="py-6 sm:py-10 pb-28 lg:pb-12 min-h-[calc(100vh-140px)]">
      <Container className="max-w-6xl">
        <CheckoutView locale={locale} />
      </Container>
    </main>
  );
}
