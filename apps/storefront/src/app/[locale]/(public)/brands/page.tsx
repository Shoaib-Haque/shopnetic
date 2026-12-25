import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import type { StorefrontBrandItem } from '@shopnetic/contracts';
import { EmptyState, Monogram, Surface } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { fetchBrandDirectory } from '@/features/catalog/api';
import { Breadcrumbs } from '@/features/catalog/components/breadcrumbs';
import { JsonLd, breadcrumbListLd, absoluteUrl } from '@/lib/json-ld';
import { localized } from '@/lib/localized';
import { isAislesEnabled } from '@/features/redesign/switch';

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

  const [t, tc, tl, brands, aisles] = await Promise.all([
    getTranslations({ locale, namespace: 'catalog.brands' }),
    getTranslations({ locale, namespace: 'common' }),
    getTranslations({ locale, namespace: 'catalog.listing' }),
    fetchBrandDirectory(),
    isAislesEnabled(),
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
    <main>
      <JsonLd data={breadcrumbListLd(crumbs)} />
      <Container className="flex flex-col gap-6 py-6">
        <Breadcrumbs items={crumbs} />

        <div className="flex flex-col gap-2">
          <h1
            className={
              aisles
                ? 'aisle-heading text-[clamp(2.4rem,5.5vw,4.6rem)] text-[var(--ink)]'
                : 'text-h1 text-foreground'
            }
          >
            {t('directoryTitle')}
          </h1>
          <p className="text-body-sm text-muted-foreground">{t('directoryMetaDescription')}</p>
        </div>

        {brands.length === 0 ? (
          <Surface className="py-6">
            <EmptyState
              illustration="search"
              title={t('empty')}
              description={t('emptyHint')}
              action={{ href: `/${locale}/search`, label: tl('browseAll') }}
            />
          </Surface>
        ) : (
          <div className="flex flex-col gap-8">
            {/* A–Z Alphabet Jump Bar */}
            <nav
              aria-label={t('jumpTo')}
              className="sticky top-2 z-sticky overflow-x-auto rounded-card bg-surface/95 p-2 shadow-2 backdrop-blur"
            >
              <div className="flex min-w-max items-center justify-start gap-1 sm:justify-center">
                {ALPHABET.map((letter) => {
                  const count = grouped.get(letter)?.length ?? 0;
                  const hasBrands = count > 0;
                  return hasBrands ? (
                    <a
                      key={letter}
                      href={`#letter-${letter === '#' ? 'num' : letter}`}
                      className="flex size-11 items-center justify-center rounded-control text-body-sm font-semibold text-foreground transition-colors duration-fast hover:bg-primary hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {letter}
                    </a>
                  ) : (
                    <span
                      key={letter}
                      aria-disabled="true"
                      className="flex size-11 cursor-not-allowed items-center justify-center rounded-control text-caption text-muted-foreground/40"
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
                  <section key={letter} id={sectionId} className="flex scroll-mt-20 flex-col gap-4">
                    <div className="flex items-baseline gap-2">
                      <h2 className="text-h2 text-foreground">{letter}</h2>
                      <span className="text-caption text-muted-foreground">
                        {t('brandCount', { count: list.length })}
                      </span>
                    </div>

                    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 md:gap-4 lg:grid-cols-5 lg:gap-6 xl:grid-cols-6">
                      {list.map((brand) => {
                        const displayName = localized(brand.displayNameI18n, locale, brand.name);
                        return (
                          <li key={brand.id}>
                            <Surface
                              as="article"
                              variant="interactive"
                              padding="sm"
                              className="group relative flex h-full flex-col gap-3"
                            >
                              {/* Logo-first card (plan/40 section 5.7); no logo → monogram (D6). */}
                              <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[calc(var(--radius-card)-4px)] bg-surface-sunken">
                                {brand.logoUrl ? (
                                  <img
                                    src={brand.logoUrl}
                                    alt={t('logoAlt', { name: displayName })}
                                    width={160}
                                    height={120}
                                    loading="lazy"
                                    className="size-full object-contain p-4"
                                  />
                                ) : (
                                  <Monogram name={displayName} size="lg" decorative />
                                )}
                              </div>
                              <div className="flex flex-col gap-0.5">
                                <h3 className="line-clamp-1 text-body-sm font-medium text-foreground pointer-fine:group-hover:text-primary pointer-fine:group-hover:underline">
                                  <Link
                                    href={`/${locale}/brands/${brand.slug}`}
                                    className="after:absolute after:inset-0 after:rounded-card focus-visible:outline-none"
                                  >
                                    {displayName}
                                  </Link>
                                </h3>
                                <span className="text-caption text-muted-foreground">
                                  {t('productCount', { count: brand.productCount })}
                                </span>
                              </div>
                            </Surface>
                          </li>
                        );
                      })}
                    </ul>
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
