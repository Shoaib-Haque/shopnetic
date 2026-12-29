import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { ADMIN_PARCEL_VIEWS, DELIVERY_VIEWS } from '@shopnetic/contracts';
import { AllParcelsView, DeliveriesView } from '@/features/deliveries';
import { ADMIN_BASE_PATH } from '@/config/site';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

const tabSchema = z.enum([...DELIVERY_VIEWS, 'cash']);
const adminTabSchema = z.enum(ADMIN_PARCEL_VIEWS);

export const generateMetadata = pageTitle('admin.nav.deliveries');

export default async function DeliveriesPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ view?: string | string[]; list?: string | string[] }>;
}) {
  const [{ locale }, { view, list }] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const staff = await getCurrentStaff();
  const roles = staff?.roles ?? [];
  const delivers = roles.includes('DELIVERY_STAFF');
  // The API asks for `order:manage`.
  const manages = roles.includes('ADMIN') || roles.includes('SUPER_ADMIN');
  if (!delivers && !manages) notFound();
  const all = manages && (!delivers || list === 'all');
  const t = await getTranslations('deliveries');
  return (
    <>
      {delivers && manages ? (
        <p className="mx-auto mb-2 max-w-4xl text-sm">
          <Link
            href={all ? '?view=mine' : '?list=all'}
            className="inline-flex min-h-11 items-center underline underline-offset-2"
          >
            {t(all ? 'all.toMine' : 'all.title')}
          </Link>
        </p>
      ) : null}
      {all ? (
        <AllParcelsView
          locale={locale}
          ordersPath={`/${locale}/${ADMIN_BASE_PATH}/orders`}
          initialView={adminTabSchema.catch('active').parse(view)}
        />
      ) : (
        <DeliveriesView locale={locale} initialView={tabSchema.catch('pickup').parse(view)} />
      )}
    </>
  );
}
