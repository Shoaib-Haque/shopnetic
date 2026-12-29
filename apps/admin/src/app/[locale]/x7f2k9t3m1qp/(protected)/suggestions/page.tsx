import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { SuggestionsView } from '@/features/reco/suggestions-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.suggestions');

/** plan/52 RC5 (RC-T38, RC-T39): rail switches, hidden products, "Why is this suggested?". */
export default async function AdminSuggestionsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, sp, staff] = await Promise.all([params, searchParams, getCurrentStaff()]);
  setRequestLocale(locale);
  const permissions = staff?.permissions ?? [];
  if (!permissions.includes('reco:read')) notFound();
  const target = z.string().uuid().safeParse(sp.target);
  return (
    <SuggestionsView
      locale={locale}
      basePath={ADMIN_BASE_PATH}
      canManage={permissions.includes('reco:manage')}
      canReconcile={permissions.includes('payment:reconcile')}
      targetId={target.success ? target.data : null}
    />
  );
}
