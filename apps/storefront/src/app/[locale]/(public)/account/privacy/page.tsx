import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { SuggestionsSettings } from '@/features/reco/components/suggestions-settings';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.reco.accountPage' });
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** plan/52 RC-T36: the buyer's "Personalised suggestions" switch and "Clear my history". */
export default async function AccountPrivacyPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.reco.accountPage');
  const tFooter = await getTranslations('common.footer');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <SuggestionsSettings />
        <Link
          href={`/${locale}/privacy/suggestions`}
          className="inline-flex min-h-11 items-center text-caption font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {tFooter('suggestions')}
        </Link>
      </Container>
    </main>
  );
}
