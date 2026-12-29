import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { ShippingCostsView } from '@/features/carrier-labels/shipping-costs-view';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.shippingCosts');

/** plan/50 SH-T83: Operations → Shipping costs (`shipping:labels:read`). */
export default async function AdminShippingCostsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  if (!(staff?.permissions ?? []).includes('shipping:labels:read')) notFound();
  return <ShippingCostsView />;
}
