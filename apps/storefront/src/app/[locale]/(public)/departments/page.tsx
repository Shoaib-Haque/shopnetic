import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { fetchCategories } from '@/features/catalog/api';
import { localized } from '@/lib/localized';
import { aisleClassName, resolveAisleColor } from '@/features/redesign/aisle-palette';
import { isAislesEnabled } from '@/features/redesign/switch';

interface DepartmentsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: DepartmentsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'catalog.redesign.departmentsPage' });
  return { title: t('metaTitle'), description: t('intro') };
}

/**
 * Full department directory page (plan/54 SR-D10, test A10).
 * Every active department gets its assigned palette colour plus written name (SR-P4)
 * and links to its subcategories.
 */
export default async function DepartmentsPage({ params }: DepartmentsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  // Part of the redesign only; the old look has no such page (SR-P8).
  if (!(await isAislesEnabled())) notFound();
  const [t, categories] = await Promise.all([
    getTranslations('catalog.redesign.departmentsPage'),
    fetchCategories(),
  ]);
  const visible = categories.filter(
    (c) => !/^fx[- ]/i.test(c.slug) && !/^FX\s/.test(c.nameI18n.en ?? ''),
  );
  const roots = visible
    .filter((c) => !c.parentId)
    .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
  const byParent = new Map<string, typeof visible>();
  for (const c of visible) {
    if (!c.parentId) continue;
    const list = byParent.get(c.parentId) ?? [];
    list.push(c);
    byParent.set(c.parentId, list);
  }

  return (
    <main>
      <section className="px-[var(--gut)] pb-6 pt-12">
        <h1 className="aisle-heading text-[clamp(2.4rem,5.5vw,4.6rem)] text-[var(--ink)]">
          {t('title')}
        </h1>
        <p className="mt-2 max-w-xl text-sm text-[var(--soft)]">{t('intro')}</p>
      </section>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        {roots.map((root, idx) => {
          const token = resolveAisleColor({
            colorToken: root.colorToken,
            slug: root.slug,
            fallbackIndex: idx,
          });
          const children = (byParent.get(root.id) ?? []).sort((a, b) => a.position - b.position);
          const rootName = localized(root.nameI18n, locale, root.slug);
          return (
            <section
              key={root.id}
              className={`${aisleClassName(token)} flex min-h-[260px] flex-col bg-[var(--a)] p-7 text-[var(--on)]`}
            >
              <Link href={`/${locale}/c/${root.slug}`} className="group">
                <h2 className="aisle-heading text-3xl group-hover:underline">{rootName}</h2>
              </Link>
              {children.length > 0 ? (
                <ul className="mt-5 grid gap-1.5 text-sm font-medium">
                  {children.map((sub) => (
                    <li key={sub.id}>
                      <Link
                        href={`/${locale}/c/${root.slug}/${sub.slug}`}
                        className="hover:underline"
                      >
                        {localized(sub.nameI18n, locale, sub.slug)}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-4 text-sm opacity-80">{t('browseAll', { name: rootName })}</p>
              )}
              <Link
                href={`/${locale}/c/${root.slug}`}
                className="mt-auto pt-6 text-sm font-bold underline underline-offset-4"
              >
                {t('shop', { name: rootName })} <span aria-hidden="true">&rarr;</span>
              </Link>
            </section>
          );
        })}
      </div>
    </main>
  );
}
