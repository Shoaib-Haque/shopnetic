import { curatedRoots } from '@/config/nav';
import type { CategoryItem } from '@/features/catalog/api';
import { localized } from '@/lib/localized';
import { resolveAisleColor, type AisleColorToken } from './aisle-palette';

export interface DepartmentChild {
  slug: string;
  name: string;
  /** Missing when the counts could not be loaded. */
  count?: number;
}

export interface Department extends DepartmentChild {
  token: AisleColorToken;
  imageUrl: string | null;
  children: DepartmentChild[];
}

export interface DepartmentMenu {
  /** In the department row and as colour columns in the menu (SR-D10: at most five). */
  featured: Department[];
  /** Every other top-level department, so nothing staff add is ever missing. */
  more: Department[];
}

export const MAX_FEATURED_DEPARTMENTS = 5;

/** The departments menu from the real category tree, never from a fixed list (plan/54 SR-T25). */
export function buildDepartmentMenu(
  categories: readonly CategoryItem[],
  counts: Readonly<Record<string, number>>,
  images: Readonly<Record<string, string | null>>,
  locale: string,
): DepartmentMenu {
  const known = Object.keys(counts).length > 0;
  const base = (c: CategoryItem): DepartmentChild => ({
    slug: c.slug,
    name: localized(c.nameI18n, locale, c.slug),
    ...(known ? { count: counts[c.slug] ?? 0 } : {}),
  });
  const byPosition = (a: CategoryItem, b: CategoryItem) => a.position - b.position;
  const roots = categories
    .filter((c) => !c.parentId)
    .sort(byPosition)
    .map(
      (root, i): Department => ({
        ...base(root),
        token: resolveAisleColor({
          colorToken: root.colorToken,
          slug: root.slug,
          fallbackIndex: i,
        }),
        imageUrl: images[root.slug] ?? null,
        children: categories
          .filter((c) => c.parentId === root.id)
          .sort(byPosition)
          .map(base),
      }),
    );
  const featured = curatedRoots(roots).slice(0, MAX_FEATURED_DEPARTMENTS);
  return { featured, more: roots.filter((r) => !featured.includes(r)) };
}

/** Top-level department slug of `/{locale}/c/{root}/...`, or null on any other page. */
export function departmentOfPath(pathname: string): string | null {
  return /^\/[^/]+\/c\/([^/]+)/.exec(pathname)?.[1] ?? null;
}
