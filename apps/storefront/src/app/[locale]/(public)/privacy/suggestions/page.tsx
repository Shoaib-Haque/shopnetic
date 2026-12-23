import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { SuggestionsSettings } from '@/features/reco/components/suggestions-settings';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.reco.publicPage' });
  return {
    title: t('metaTitle'),
    description: t('intro'),
    alternates: { canonical: `/${locale}/privacy/suggestions` },
  };
}

/**
 * plan/52 RC-T16: what browsing history Shopnetic keeps for suggestions, and the switch (a guest's
 * is kept for this browser). Part of the privacy notice; the full notice is launch work (`21`).
 */
export default async function SuggestionsPrivacyPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.reco.publicPage');

  const section = (title: string, lines: string[]) => (
    <section className="space-y-2">
      <h2 className="text-h3 text-foreground">{title}</h2>
      {lines.map((line) => (
        <p key={line} className="text-body text-muted-foreground">
          {line}
        </p>
      ))}
    </section>
  );

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl space-y-6">
        <div className="space-y-2">
          <h1 className="text-h1 text-foreground">{t('title')}</h1>
          <p className="text-body text-muted-foreground">{t('intro')}</p>
        </div>
        {section(t('whatTitle'), [t('what1'), t('what2'), t('what3')])}
        {section(t('whoTitle'), [t('who1')])}
        {section(t('controlTitle'), [t('control1'), t('control2')])}
        <SuggestionsSettings />
      </Container>
    </main>
  );
}
