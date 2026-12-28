import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { OrdersListView } from '@/features/orders/components/orders-list-view';
import { isAislesEnabled } from '@/features/redesign/switch';
import { OrdersBuyAgain } from '@/features/reco/components/orders-buy-again';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'orders.account' });
  return {
    title: `${t('title')} | Shopnetic`,
    robots: { index: false, follow: false },
  };
}

export default async function AccountOrdersPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'orders.account' });

  return (
    <main className="py-6 sm:py-10 min-h-[calc(100vh-140px)]">
      <Container className="max-w-4xl space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t('title')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        {/* plan/52 RC-T30: "Buy again" above the orders; absent with fewer than 4 products. */}
        <OrdersBuyAgain locale={locale} aisles={await isAislesEnabled()} />

        <OrdersListView locale={locale} />
      </Container>
    </main>
  );
}
