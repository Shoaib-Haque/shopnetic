import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AisleWishlistView } from '@/features/redesign/components/aisle-wishlist-view';
import { isAislesEnabled } from '@/features/redesign/switch';

interface WishlistPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: WishlistPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'catalog.wishlist' });
  return { title: t('metaTitle'), robots: { index: false, follow: true } };
}

export default async function WishlistPage({ params }: WishlistPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Part of the redesign only; the old look has no wishlist (SR-P8).
  if (!(await isAislesEnabled())) notFound();
  return (
    <main>
      <AisleWishlistView locale={locale} />
    </main>
  );
}
