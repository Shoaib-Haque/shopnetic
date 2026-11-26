import { getTranslations, setRequestLocale } from 'next-intl/server';
import { NotificationTemplatesView } from '@/features/notifications/notification-templates-view';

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
