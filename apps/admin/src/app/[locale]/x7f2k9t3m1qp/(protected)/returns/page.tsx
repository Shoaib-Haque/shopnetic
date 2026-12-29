import { AdminReturnsView } from '@/features/returns/admin-returns-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const dynamic = 'force-dynamic';

type PageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ return?: string | string[] }>;
};

export const generateMetadata = pageTitle('admin.nav.returns');

export default async function AdminReturnsPage({ params, searchParams }: PageProps) {
  const [{ locale }, query, staff] = await Promise.all([params, searchParams, getCurrentStaff()]);
  // plan/47 RT5 (RT-T22): the actions are for `return:manage`; the API checks it again.
  const canManage = (staff?.permissions ?? []).includes('return:manage');
  // `?return=RT-…` opens that return (the links on Carrier labels, plan/50 SH6b).
  const openReturn = typeof query.return === 'string' ? query.return : undefined;
  return (
    <AdminReturnsView
      locale={locale}
      canManage={canManage}
      {...(openReturn ? { openReturn } : {})}
    />
  );
}
