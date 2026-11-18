import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { AccountDetails } from '@/features/header/components/account-details';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.accountPage' });
  // Per-user page: never indexed, never followed.
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/**
 * Minimal account page (owner decision 2026-11-18, Phase 10): who you're
 * signed in as, email verification state, orders placeholder, sign out.
 * Static shell; the per-viewer part is a client island (see AccountDetails).
 */
export default async function AccountPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.accountPage');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl">
        <h1 className="mb-6 text-2xl font-bold tracking-tight">{t('title')}</h1>
        <AccountDetails locale={locale} />
      </Container>
    </main>
  );
}
