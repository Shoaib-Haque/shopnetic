import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { CartView } from '@/features/cart/components/cart-view';
import { isAislesEnabled } from '@/features/redesign/switch';
import { AisleCartZipBanner } from '@/features/redesign/components/aisle-cart-zip-banner';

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
  const aisles = await isAislesEnabled();

  return (
    <main
      className={
        aisles
          ? 'min-h-[calc(100vh-14rem)] bg-[var(--paper)] text-[var(--ink)]'
          : 'min-h-[calc(100vh-14rem)] bg-canvas'
      }
    >
      <CartView
        locale={locale}
        aisles={aisles}
        banner={aisles ? <AisleCartZipBanner locale={locale} /> : null}
      />
    </main>
  );
}
