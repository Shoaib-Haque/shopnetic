import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { LedgerView } from '@/features/ledger/ledger-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.ledger');

export default async function LedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ account?: string | string[] }>;
}) {
  const [{ locale }, { account }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  // plan/47 RT5: the returns console links a seller's escrow account.
  const initialAccount = typeof account === 'string' ? account.slice(0, 120) : '';
  return <LedgerView locale={locale} initialAccount={initialAccount} />;
}
