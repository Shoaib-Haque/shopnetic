import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { ReconciliationView } from '@/features/reconciliation/reconciliation-view';

export default async function AdminReconciliationPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <ReconciliationView locale={locale} root={`/${locale}/${ADMIN_BASE_PATH}`} />;
}
