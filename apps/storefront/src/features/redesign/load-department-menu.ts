import 'server-only';
import { curatedRoots } from '@/config/nav';
import {
  fetchCategoryCounts,
  fetchDepartmentTiles,
  type CategoryItem,
} from '@/features/catalog/api';
import { buildDepartmentMenu, type DepartmentMenu } from './department-menu';

/** Departments with counts and pictures for the header and the home page (both requests are cached). */
export async function loadDepartmentMenu(
  categories: readonly CategoryItem[],
  locale: string,
): Promise<DepartmentMenu> {
  const featured = curatedRoots(categories.filter((c) => !c.parentId)).map((c) => c.slug);
  const [counts, tiles] = await Promise.all([
    fetchCategoryCounts(),
    fetchDepartmentTiles(featured),
  ]);
  const images = Object.fromEntries(
    (tiles ?? []).map((tile) => [
      tile.departmentSlug,
      tile.subCategories.find((s) => s.imageUrl)?.imageUrl ?? null,
    ]),
  );
  return buildDepartmentMenu(categories, counts, images, locale);
}
