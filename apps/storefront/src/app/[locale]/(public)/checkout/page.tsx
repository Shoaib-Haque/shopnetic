import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { CheckoutView } from '@/features/checkout/components/checkout-view';
import { isAislesEnabled } from '@/features/redesign/switch';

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
  const [t, aisles] = await Promise.all([getTranslations('checkout'), isAislesEnabled()]);

  return (
    <main className="py-6 sm:py-10 pb-28 lg:pb-12 min-h-[calc(100vh-140px)]">
      <Container className="max-w-6xl">
        {aisles ? (
          <div className="mb-8">
            {/* CheckoutView has the h1 for screen readers. */}
            <p
              aria-hidden="true"
              className="aisle-heading text-[clamp(2.2rem,4.5vw,3.8rem)] text-[var(--ink)]"
            >
              {t('title')}
            </p>
            <p className="mt-1 text-sm text-[var(--soft)]">{t('subtitle')}</p>
          </div>
        ) : null}
        <CheckoutView locale={locale} />
      </Container>
    </main>
  );
}
