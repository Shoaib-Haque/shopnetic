import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { LedgerView } from '@/features/ledger/ledger-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';

export default async function LedgerPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const roles = (await getCurrentStaff())?.roles ?? [];
  if (!roles.includes('ADMIN') && !roles.includes('SUPER_ADMIN')) notFound();
  return <LedgerView locale={locale} />;
}
