import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { AisleWishlistView } from '@/features/redesign/components/aisle-wishlist-view';

export const metadata: Metadata = {
  title: 'Wishlist | Shopnetic',
  robots: { index: false, follow: true },
};

export default async function WishlistPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return (
    <main>
      <AisleWishlistView locale={locale} />
    </main>
  );
}
