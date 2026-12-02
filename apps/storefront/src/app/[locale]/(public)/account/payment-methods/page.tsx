import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { PaymentMethodsView } from '@/features/account/payment-methods-view';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.paymentMethods' });
  // Per-user page: never indexed, never followed.
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** plan/44 SP-T15: saved cards management. Static shell; the per-viewer part is a client island. */
export default async function AccountPaymentMethodsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.paymentMethods');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <PaymentMethodsView locale={locale} />
      </Container>
    </main>
  );
}
