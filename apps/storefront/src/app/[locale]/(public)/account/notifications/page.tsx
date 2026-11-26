import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Container } from '@/components/layout/container';
import { NotificationPreferencesView } from '@/features/notifications/notification-preferences-view';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common.notificationPreferences' });
  return { title: t('metaTitle'), robots: { index: false, follow: false } };
}

export default async function AccountNotificationsPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('common.notificationPreferences');

  return (
    <main className="py-6 sm:py-10">
      <Container className="max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <NotificationPreferencesView />
      </Container>
    </main>
  );
}
