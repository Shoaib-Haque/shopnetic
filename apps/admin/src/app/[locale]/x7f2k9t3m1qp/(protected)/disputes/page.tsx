import { setRequestLocale } from 'next-intl/server';
import { DisputesAdminView } from '@/features/disputes/disputes-admin-view';

export default async function AdminDisputesPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <DisputesAdminView locale={locale} />;
}
