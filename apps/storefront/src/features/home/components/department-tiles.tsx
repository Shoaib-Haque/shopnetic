import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { DepartmentTile } from '@shopnetic/contracts';
import { Monogram, ResponsiveImage, Surface } from '@shopnetic/ui';
import type { CategoryItem } from '@/features/catalog/api';
import { NAV_CATEGORY_SLUGS, curatedRoots } from '@/config/nav';
import { localized } from '@/lib/localized';

const CELLS = 4;

/**
 * Image-less tiles from the category tree — used when the tiles request fails,
 * so the section degrades to monograms instead of disappearing.
 */
export function fallbackTiles(categories: readonly CategoryItem[]): DepartmentTile[] {
  const roots = curatedRoots(categories.filter((c) => !c.parentId));
  return roots.map((root) => ({
    departmentSlug: root.slug,
    departmentNameI18n: root.nameI18n,
    subCategories: categories
      .filter((c) => c.parentId === root.id)
      .sort((a, b) => a.position - b.position)
      .slice(0, CELLS)
      .map((c) => ({ slug: c.slug, nameI18n: c.nameI18n, imageUrl: null })),
  }));
}

interface DepartmentTilesProps {
  tiles: readonly DepartmentTile[];
  locale: string;
}

/**
 * "Shop by department" (plan/40 section 5.2): one interactive Surface per
 * curated department with a 2×2 grid of sub-category cells. A cell shows the
 * top product photo of that sub-category, or a Monogram when there is none.
 */
export async function DepartmentTiles({ tiles, locale }: DepartmentTilesProps) {
  const t = await getTranslations('catalog.home');
  // Keep the curated order even if the API returns another.
  const ordered = NAV_CATEGORY_SLUGS.flatMap((slug) =>
    tiles.filter((tile) => tile.departmentSlug === slug),
  );
  if (ordered.length === 0) return null;

  return (
    <section aria-labelledby="home-departments">
      <h2 id="home-departments" className="sr-only">
        {t('departmentsTitle')}
      </h2>
      <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:gap-6 xl:grid-cols-4">
        {ordered.map((tile) => {
          const deptName = localized(tile.departmentNameI18n, locale, tile.departmentSlug);
          const deptHref = `/${locale}/c/${tile.departmentSlug}`;
          return (
            <li key={tile.departmentSlug} className="flex">
              <Surface
                variant="interactive"
                padding="sm"
                className="flex w-full flex-col gap-3 sm:p-4"
              >
                <h3 className="line-clamp-1 text-h3 text-foreground">{deptName}</h3>
                {tile.subCategories.length > 0 ? (
                  <ul className="grid flex-1 grid-cols-2 gap-2 sm:gap-3">
                    {tile.subCategories.slice(0, CELLS).map((sub) => {
                      const name = localized(sub.nameI18n, locale, sub.slug);
                      return (
                        <li key={sub.slug}>
                          <Link
                            href={`${deptHref}/${sub.slug}`}
                            className="group flex flex-col gap-1 rounded-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span className="flex aspect-square items-center justify-center overflow-hidden rounded-control bg-surface-sunken">
                              {sub.imageUrl ? (
                                <ResponsiveImage
                                  src={sub.imageUrl}
                                  alt=""
                                  loading="lazy"
                                  width={160}
                                  height={160}
                                  sizes="(max-width: 640px) 22vw, 120px"
                                  pictureClassName="h-full w-full"
                                  className="h-full w-full object-contain p-1.5 mix-blend-multiply transition-transform duration-base ease-out-soft group-hover:scale-[1.03] dark:mix-blend-normal"
                                />
                              ) : (
                                <Monogram name={name} size="md" decorative />
                              )}
                            </span>
                            <span className="line-clamp-1 text-caption text-foreground group-hover:underline sm:text-body-sm">
                              {name}
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <span className="flex aspect-square items-center justify-center rounded-control bg-surface-sunken">
                    <Monogram name={deptName} size="lg" />
                  </span>
                )}
                <Link
                  href={deptHref}
                  className="inline-flex min-h-11 items-center self-start text-body-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t('shopDepartment', { name: deptName })}
                </Link>
              </Surface>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
