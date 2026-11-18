import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CartView } from '@/features/cart/components/cart-view';

interface CartPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: CartPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'cart' });

  return {
    title: `${t('title')} | Shopnetic`,
    robots: {
      index: false,
      follow: false,
    },
  };
}

export default async function CartPage({ params }: CartPageProps) {
  const { locale } = await params;

  return (
    <main id="main" className="min-h-[calc(100vh-14rem)] bg-background">
      <CartView locale={locale} />
    </main>
  );
}
