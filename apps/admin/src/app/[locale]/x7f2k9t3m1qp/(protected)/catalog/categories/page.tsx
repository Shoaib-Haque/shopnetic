import { setRequestLocale } from 'next-intl/server';
import { ADMIN_BASE_PATH } from '@/config/site';
import { CategoryList } from '@/features/catalog/categories/category-list';
import { getCurrentStaff } from '@/features/staff-auth/current-actor';
import { pageTitle } from '@/config/page-title';

export const generateMetadata = pageTitle('admin.nav.categories');

export default async function CategoriesPage({ params }: { params: Promise<{ locale: string }> }) {
  const [{ locale }, staff] = await Promise.all([params, getCurrentStaff()]);
  setRequestLocale(locale);
  const canManageSlots = Boolean(staff?.permissions?.includes('campaign:manage'));
  return (
    <CategoryList
      {...(canManageSlots ? { slotsPath: `/${locale}/${ADMIN_BASE_PATH}/slots` } : {})}
    />
  );
}
