import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';

type PageProps = { params: Promise<{ locale: string }> };

/** `generateMetadata` of a signed-in page: its menu label (or a `pageTitles` text) and the app. */
export function pageTitle(key: string): (props: PageProps) => Promise<Metadata> {
  return async ({ params }) => {
    const { locale } = await params;
    const t = await getTranslations({ locale });
    return { title: `${t(key)} — Shopnetic Seller` };
  };
}
