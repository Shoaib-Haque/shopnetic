import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { DisputesAdminView } from '@/features/disputes/disputes-admin-view';

export default async function AdminDisputesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DisputesAdminView locale={locale} root={`/${locale}/${ADMIN_BASE_PATH}`} />;
}
