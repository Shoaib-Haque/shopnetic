import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { NotificationTemplatesView } from '@/features/notifications/notification-templates-view';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'admin.notificationTemplates' });
  return { title: `${t('title')} — Shopnetic Admin` };
}

export default async function AdminNotificationTemplatesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('admin.notificationTemplates');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <NotificationTemplatesView />
    </div>
  );
}
