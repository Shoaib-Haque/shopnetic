import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';
import { z } from 'zod';
import { slotKindSchema } from '@shopnetic/contracts';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { SlotsView } from '@/features/slots/slots-view';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.slots');

export default async function AdminSlotsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ locale }, sp, staff] = await Promise.all([params, searchParams, getCurrentStaff()]);
  setRequestLocale(locale);
  if (!staff?.permissions?.includes('campaign:manage')) notFound();

  const slot = slotKindSchema.safeParse(sp.slot);
  const categoryId = z.string().uuid().safeParse(sp.categoryId);
  return (
    <SlotsView
      locale={locale}
      initialSlot={slot.success ? slot.data : 'home_hero'}
      bannerCategoryId={categoryId.data}
    />
  );
}
