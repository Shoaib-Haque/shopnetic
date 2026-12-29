import { setRequestLocale } from 'next-intl/server';
import { MySessions } from '@/features/staff-sessions/components/my-sessions';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.pageTitles.mySessions');

export default async function AccountSessionsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <MySessions />;
}
