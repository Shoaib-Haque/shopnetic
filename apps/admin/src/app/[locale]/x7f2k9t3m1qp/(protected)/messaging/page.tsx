import { setRequestLocale } from 'next-intl/server';
import { AdminMessagingView } from '@/features/messaging/admin-messaging-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const dynamic = 'force-dynamic';

export const generateMetadata = pageTitle('admin.nav.messaging');

/** plan/48 MS-T20: conversations for staff (`message:moderate` / `message:investigate`). */
export default async function AdminMessagingPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  // Only decides what is shown; the API checks every call again.
  const canInvestigate = (staff?.permissions ?? []).includes('message:investigate');
  return <AdminMessagingView locale={locale} canInvestigate={canInvestigate} />;
}
