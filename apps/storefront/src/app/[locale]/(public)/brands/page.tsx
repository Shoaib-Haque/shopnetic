import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import type { StorefrontBrandItem } from '@shopnetic/contracts';
import { Container } from '@/components/layout/container';
import { fetchBrandDirectory } from '@/features/catalog/api';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { JsonLd, breadcrumbListLd, absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';

export const revalidate = 300;

interface Props {
  params: Promise<{ locale: string }>;
}

const ALPHABET = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'catalog.brands' });

  return {
    title: t('directoryMetaTitle'),
    description: t('directoryMetaDescription'),
    alternates: {
      canonical: absoluteUrl(`/${locale}/brands`),
    },
  };
}

export default async function BrandDirectoryPage({ params }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);

  const [t, tc, brands] = await Promise.all([
    getTranslations({ locale, namespace: 'catalog.brands' }),
    getTranslations({ locale, namespace: 'common' }),
    fetchBrandDirectory(),
  ]);

  const crumbs = [
    { label: tc('home'), href: `/${locale}` },
    { label: t('allBrands'), href: `/${locale}/brands` },
  ];

  // Group active brands by first letter of display name
  const grouped = new Map<string, StorefrontBrandItem[]>();
  for (const letter of ALPHABET) {
    grouped.set(letter, []);
  }

  for (const brand of brands) {
    const name = localized(brand.displayNameI18n, locale, brand.name);
    const firstChar = name.trim().charAt(0).toUpperCase();
    const bucket = /^[A-Z]$/.test(firstChar) ? firstChar : '#';
    grouped.get(bucket)?.push(brand);
  }

  // Sort within each bucket by display name
  for (const list of grouped.values()) {
    list.sort((a, b) => {
      const nameA = localized(a.displayNameI18n, locale, a.name);
      const nameB = localized(b.displayNameI18n, locale, b.name);
      return nameA.localeCompare(nameB, locale);
    });
  }

  return (
    <main className="bg-background">
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <Container className="flex flex-col gap-6 py-6">
        <Breadcrumbs items={crumbs} />

        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{t('directoryTitle')}</h1>
          <p className="text-sm text-muted-foreground">{t('directoryMetaDescription')}</p>
        </div>

        {brands.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-16 text-center">
            <p className="text-muted-foreground">{t('empty')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-8">
            {/* A–Z Alphabet Jump Bar */}
            <nav
              aria-label={t('jumpTo')}
              className="sticky top-2 z-20 overflow-x-auto rounded-lg border bg-background/95 p-2 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-background/60"
            >
              <div className="flex min-w-max items-center justify-start gap-1 sm:justify-center">
                {ALPHABET.map((letter) => {
                  const count = grouped.get(letter)?.length ?? 0;
                  const hasBrands = count > 0;
                  return hasBrands ? (
                    <a
                      key={letter}
                      href={`#letter-${letter === '#' ? 'num' : letter}`}
                      className="flex h-11 w-11 min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-sm font-semibold text-foreground transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    >
                      {letter}
                    </a>
                  ) : (
                    <span
                      key={letter}
                      aria-disabled="true"
                      className="flex h-11 w-11 min-h-[44px] min-w-[44px] cursor-not-allowed items-center justify-center rounded-md text-xs font-semibold text-muted-foreground/30"
                    >
                      {letter}
                    </span>
                  );
                })}
              </div>
            </nav>

            {/* Brand Sections */}
            <div className="flex flex-col gap-10">
              {ALPHABET.map((letter) => {
                const list = grouped.get(letter) ?? [];
                if (list.length === 0) return null;

                const sectionId = `letter-${letter === '#' ? 'num' : letter}`;

                return (
                  <section key={letter} id={sectionId} className="flex flex-col gap-4 scroll-mt-20">
                    <div className="flex items-baseline gap-2 border-b pb-2">
                      <h2 className="text-xl font-bold text-foreground">{letter}</h2>
                      <span className="text-xs text-muted-foreground">
                        {t('brandCount', { count: list.length })}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {list.map((brand) => {
                        const displayName = localized(brand.displayNameI18n, locale, brand.name);
                        const initials = displayName
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w: string) => w.charAt(0).toUpperCase())
                          .join('');

                        return (
                          <Link
                            key={brand.id}
                            href={`/${locale}/brands/${brand.slug}`}
                            className="group flex flex-col items-center gap-3 rounded-lg border bg-card p-4 text-center transition-all hover:border-primary/50 hover:shadow-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                          >
                            <div className="flex h-16 w-full items-center justify-center rounded bg-muted/40 p-2">
                              {brand.logoUrl ? (
                                <img
                                  src={brand.logoUrl}
                                  alt={t('logoAlt', { name: displayName })}
                                  width={48}
                                  height={48}
                                  className="max-h-12 max-w-full object-contain"
                                />
                              ) : (
                                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
                                  {initials || letter}
                                </div>
                              )}
                            </div>
                            <div className="flex flex-col gap-1">
                              <span className="line-clamp-1 text-sm font-semibold text-foreground group-hover:text-primary group-hover:underline">
                                {displayName}
                              </span>
                              <span className="text-xs text-muted-foreground">
                                {t('productCount', { count: brand.productCount })}
                              </span>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </Container>
    </main>
  );
}
