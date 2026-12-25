import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { cn } from '@shopnetic/ui';
import type { DepartmentMenu } from '../department-menu';
import { aisleClassName } from '../aisle-palette';
import { AisleSafeImage } from './aisle-safe-image';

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
          <li key={d.slug}>
            <Link
              href={`/${locale}/c/${d.slug}`}
              className={cn(d.colored ? aisleClassName(d.token) : 'plain')}
            >
              {d.imageUrl ? <AisleSafeImage src={d.imageUrl} alt="" /> : null}
              <b>{d.name}</b>
              {d.count !== undefined ? (
                <small>{th('productCount', { count: d.count })}</small>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
