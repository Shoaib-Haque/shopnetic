import { AdminReturnsView } from '@/features/returns/admin-returns-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
};

export default async function AdminReturnsPage({ params }: PageProps) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  // plan/47 RT5 (RT-T22): the actions are for `return:manage`; the API checks it again.
  const canManage = (staff?.permissions ?? []).includes('return:manage');
  return <AdminReturnsView locale={locale} canManage={canManage} />;
}
