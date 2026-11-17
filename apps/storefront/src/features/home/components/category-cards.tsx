import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { CategoryItem } from '@/features/catalog/api';
import { localized } from '@/lib/localized';

interface CategoryCardsProps {
  categories: CategoryItem[];
  locale: string;
  /** Max number of department cards. */
  limit?: number;
}

/**
 * "Shop by department" cards: one card per root category with up to four
 * sub-category tiles. Categories carry no imagery yet, so tiles use a
 * monogram on a tinted square — swap for category images once media exists.
 */
export async function CategoryCards({ categories, locale, limit = 8 }: CategoryCardsProps) {
  const t = await getTranslations('catalog.home');

  const childrenOf = new Map<string, CategoryItem[]>();
  for (const c of categories) {
    if (!c.parentId) continue;
    const list = childrenOf.get(c.parentId) ?? [];
    list.push(c);
    childrenOf.set(c.parentId, list);
  }

  const roots = categories
    .filter((c) => !c.parentId)
    .sort((a, b) => a.position - b.position)
    // Departments with sub-categories first — they make the richer card.
    .sort((a, b) => Number(childrenOf.has(b.id)) - Number(childrenOf.has(a.id)))
    .slice(0, limit);

  if (roots.length === 0) return null;

  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {roots.map((root, index) => {
        const rootName = localized(root.nameI18n, locale, root.slug);
        const kids = (childrenOf.get(root.id) ?? [])
          .sort((a, b) => a.position - b.position)
          .slice(0, 4);
        const rootHref = `/${locale}/c/${root.slug}`;

        return (
          <li
            key={root.id}
            // Phones show the first four departments; the rest are one tap away in the nav strip.
            className={`${index >= 4 ? 'hidden sm:flex' : 'flex'} flex-col rounded-md bg-background p-4 shadow-sm`}
          >
            <h2 className="mb-3 line-clamp-1 text-lg font-bold tracking-tight">{rootName}</h2>

            {kids.length > 0 ? (
              <ul className="grid flex-1 grid-cols-2 gap-3">
                {kids.map((kid) => {
                  const name = localized(kid.nameI18n, locale, kid.slug);
                  return (
                    <li key={kid.id}>
                      <Link
                        href={`${rootHref}/${kid.slug}`}
                        className="group flex flex-col gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          aria-hidden="true"
                          className="flex aspect-[4/3] items-center justify-center rounded bg-primary/10 text-2xl font-bold text-primary transition-colors group-hover:bg-primary/15"
                        >
                          {name.charAt(0).toUpperCase()}
                        </span>
                        <span className="line-clamp-1 text-xs text-foreground group-hover:underline">
                          {name}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <Link
                href={rootHref}
                aria-hidden="true"
                tabIndex={-1}
                className="flex flex-1 items-center justify-center rounded bg-primary/10 text-5xl font-bold text-primary transition-colors hover:bg-primary/15"
              >
                {rootName.charAt(0).toUpperCase()}
              </Link>
            )}

            <Link
              href={rootHref}
              className="mt-3 self-start text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {t('shopDepartment', { name: rootName })}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
