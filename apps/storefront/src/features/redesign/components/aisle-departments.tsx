import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Monogram, cn } from '@shopnetic/ui';
import type { DepartmentMenu } from '../department-menu';
import { aisleClassName } from '../aisle-palette';
import { AisleSafeImage } from './aisle-safe-image';

/** Subcategories written under each department (SR-Q11); the menu has all of them. */
const MAX_CHILDREN = 4;

/** "Shop by department" from the real categories, so a department staff add shows up by itself. */
export async function AisleDepartments({ menu, locale }: { menu: DepartmentMenu; locale: string }) {
  const [t, th] = await Promise.all([
    getTranslations('catalog.home'),
    getTranslations('common.header'),
  ]);
  const departments = [
    ...menu.featured.map((d) => ({ ...d, colored: true })),
    ...menu.more.map((d) => ({ ...d, colored: false })),
  ];
  if (departments.length === 0) return null;

  return (
    <section aria-labelledby="home-departments" className="aisle-row">
      <div className="aisle-row-head">
        <h2 id="home-departments" className="aisle-heading aisle-h2 text-[var(--ink)]">
          {t('departmentsTitle')}
        </h2>
      </div>
      <ul className="aisle-deps">
        {departments.map((d) => (
          <li key={d.slug} className="flex flex-col">
            <Link
              href={`/${locale}/c/${d.slug}`}
              className={cn('dep', d.colored ? aisleClassName(d.token) : 'plain')}
            >
              {d.imageUrl ? (
                <AisleSafeImage src={d.imageUrl} alt="" />
              ) : (
                <Monogram name={d.name} size="lg" decorative />
              )}
              <b>{d.name}</b>
              {d.count !== undefined ? (
                <small>{th('productCount', { count: d.count })}</small>
              ) : null}
            </Link>
            {/* Empty ones stay in the menu only. */}
            <ul className="mt-2 px-1 empty:hidden">
              {d.children
                .filter((c) => c.count !== 0)
                .slice(0, MAX_CHILDREN)
                .map((c) => (
                  <li key={c.slug}>
                    <Link
                      href={`/${locale}/c/${d.slug}/${c.slug}`}
                      className="block truncate py-1 text-sm text-[var(--ink)] hover:underline"
                    >
                      {c.name}
                    </Link>
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}
