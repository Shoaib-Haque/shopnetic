import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { deliveryViewSchema } from '@shopnetic/contracts';
import { DeliveriesView } from '@/features/deliveries';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';

export default async function DeliveriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const [{ locale }, { view }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const staff = await getCurrentStaff();
  if (!staff?.roles?.includes('DELIVERY_STAFF')) notFound();
  return (
    <DeliveriesView locale={locale} initialView={deliveryViewSchema.catch('pickup').parse(view)} />
  );
}
