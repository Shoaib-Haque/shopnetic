import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { DigitalItems } from '@/features/digital/components/digital-items';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.digital' });
  // Per-user page: never indexed, never followed.
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

/** plan/51 DG3: "My downloads", every file and key the buyer bought. Static shell, client island. */
export default async function AccountDownloadsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.digital');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <DigitalItems locale={locale} />
      </Container>
    </main>
  );
}
