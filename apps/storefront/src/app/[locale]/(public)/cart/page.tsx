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
      {aisles ? (
        <div className="px-[var(--gut)] pt-10 pb-2">
          <h1 className="aisle-heading text-[clamp(2.4rem,5vw,4.2rem)] text-[var(--ink)]">
            Your cart
          </h1>
          <p className="mt-1 text-sm text-[var(--soft)]">
            Grouped into one parcel per independent shop.
          </p>
          <AisleCartZipBanner />
        </div>
      ) : null}
      <CartView locale={locale} />
    </main>
  );
}
