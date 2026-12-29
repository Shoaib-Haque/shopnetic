import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { ChangePassword } from '@/features/account/change-password';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'auth' });
  // Per-user page: never indexed, never followed.
  return { title: t('password.changeTitle'), robots: { index: false, follow: false } };
}

/** RV-4. Static shell; the per-viewer part is a client island. */
export default async function AccountPasswordPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('auth');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('password.changeTitle')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('password.changeIntro')}</p>
        </div>
        <ChangePassword locale={locale} />
      </Container>
    </main>
  );
}
