import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getSellerSession } from '@/features/seller-api/proxy-with-bearer';
import { SellerNotificationPreferencesView } from '@/features/notifications/seller-notification-preferences-view';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'notificationPreferences' });
  return { title: `${t('title')} — Shopnetic Seller` };
}

export default async function SellerNotificationSettingsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { actor } = await getSellerSession();
  if (!actor) {
    redirect(`/${locale}/login?returnTo=/${locale}/settings/notifications`);
  }
  const t = await getTranslations('notificationPreferences');

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-h1 text-foreground">{t('title')}</h1>
        <p className="text-body-sm text-muted-foreground">{t('subtitle')}</p>
      </div>
      <SellerNotificationPreferencesView />
    </main>
  );
}
