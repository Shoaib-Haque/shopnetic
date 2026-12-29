import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { ReconciliationView } from '@/features/reconciliation/reconciliation-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.reconciliation');

export default async function AdminReconciliationPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  return <ReconciliationView locale={locale} root={`/${locale}/${ADMIN_BASE_PATH}`} />;
}
