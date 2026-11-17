import type { Metadata } from 'next';
import { Container } from '@/components/layout/container';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { ChevronRight, PackageOpen } from 'lucide-react';
import { searchProducts, fetchCategories } from '@/features/catalog/api';
import { ProductCard } from '@/features/catalog/components/product-card';
import { FacetSidebar } from '@/features/catalog/components/facet-sidebar';
import { SortSelect } from '@/features/catalog/components/sort-select';
import type { SearchSortBy } from '@shopnetic/contracts';

export const revalidate = 60;

interface Props {
  params: Promise<{ locale: string; path: string[] }>;
  searchParams: Promise<{
    q?: string;
    brandIds?: string | string[];
    minPrice?: string;
    maxPrice?: string;
    inStockOnly?: string;
    sortBy?: string;
    page?: string;
  }>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale, path } = await params;
  const sp = await searchParams;
  const leafSlug = path[path.length - 1] || 'category';
  const titleSlug = leafSlug.charAt(0).toUpperCase() + leafSlug.slice(1);
  const hasFilters = Boolean(sp.brandIds || sp.minPrice || sp.maxPrice || sp.inStockOnly || sp.q);

  return {
    title: `${titleSlug} — Shopnetic`,
    description: `Shop the best deals on ${titleSlug} on Shopnetic.`,
    robots: {
      index: !hasFilters,
      follow: true,
    },
    alternates: {
      canonical: `/${locale}/c/${path.join('/')}`,
    },
  };
}

export default async function CategoryPage({ params, searchParams }: Props) {
  const { locale, path } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const sp = await searchParams;

  const leafSlug = path[path.length - 1];
  if (!leafSlug) {
    notFound();
  }

  const brandIds = Array.isArray(sp.brandIds)
    ? sp.brandIds
    : sp.brandIds
      ? [sp.brandIds]
      : undefined;

  const minPrice = sp.minPrice ? Number(sp.minPrice) : undefined;
  const maxPrice = sp.maxPrice ? Number(sp.maxPrice) : undefined;
  const inStockOnly = sp.inStockOnly === 'true' ? true : undefined;
  const sortBy = (sp.sortBy as SearchSortBy) || 'relevance';
  const page = sp.page ? Math.max(1, Number(sp.page)) : 1;
  const limit = 24;

  const [categories, searchResult] = await Promise.all([
    fetchCategories(),
    searchProducts({
      categoryPath: leafSlug,
      q: sp.q,
      brandIds,
      minPrice,
      maxPrice,
      inStockOnly,
      sortBy,
      page,
      limit,
    }),
  ]);

  const currentCategory = categories.find((c) => c.slug === leafSlug);
  const categoryName = currentCategory
    ? currentCategory.nameI18n[locale] || Object.values(currentCategory.nameI18n)[0] || leafSlug
    : leafSlug;

  const hits = searchResult?.hits ?? [];
  const totalHits = searchResult?.totalHits ?? 0;
  const totalPages = searchResult?.totalPages ?? 1;

  // Breadcrumbs path
  const breadcrumbs = [
    { label: 'Home', href: `/${locale}` },
    ...path.map((segment, idx) => {
      const segCat = categories.find((c) => c.slug === segment);
      const name = segCat
        ? segCat.nameI18n[locale] || Object.values(segCat.nameI18n)[0] || segment
        : segment;
      return {
        label: name,
        href: `/${locale}/c/${path.slice(0, idx + 1).join('/')}`,
      };
    }),
  ];

  return (
    <main>
      <Container className="flex flex-col gap-6 py-6 bg-background">
        {/* Breadcrumb Navigation */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-xs text-muted-foreground overflow-x-auto py-1"
        >
          {breadcrumbs.map((bc, idx) => (
            <div key={bc.href} className="flex items-center gap-1.5 whitespace-nowrap">
              {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/50" />}
              {idx === breadcrumbs.length - 1 ? (
                <span className="font-semibold text-foreground">{bc.label}</span>
              ) : (
                <Link href={bc.href} className="hover:text-foreground transition-colors">
                  {bc.label}
                </Link>
              )}
            </div>
          ))}
        </nav>

        {/* Header bar: Title and product count */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground capitalize">
              {categoryName}
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              {t('search.resultsCount', { count: totalHits })}
            </p>
          </div>

          <SortSelect />
        </div>

        {/* Main Browse Layout: Facet Sidebar + Product Grid */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8 items-start">
          {/* Facet Sidebar Island */}
          <div className="md:col-span-1 border rounded-xl p-4 bg-card shadow-sm">
            <FacetSidebar
              brands={searchResult?.facets.brands ?? []}
              categories={searchResult?.facets.categories ?? []}
              priceStats={searchResult?.facets.priceStats}
              locale={locale}
            />
          </div>

          {/* Products Grid */}
          <div className="md:col-span-3 space-y-8">
            {hits.length > 0 ? (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-3">
                {hits.map((product) => (
                  <ProductCard key={product.id} product={product} locale={locale} />
                ))}
              </div>
            ) : (
              <div className="rounded-xl border border-dashed py-16 text-center space-y-3 bg-muted/10">
                <PackageOpen className="mx-auto h-12 w-12 text-muted-foreground/50" />
                <h2 className="text-base font-semibold text-foreground">
                  {t('search.zeroResults')}
                </h2>
                <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                  {t('search.zeroResultsHint')}
                </p>
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-4 border-t">
                {page > 1 && (
                  <Link
                    href={`/${locale}/c/${path.join('/')}?page=${page - 1}`}
                    className="px-3 py-1.5 text-xs font-medium rounded border hover:bg-muted"
                  >
                    Previous
                  </Link>
                )}
                <span className="text-xs text-muted-foreground px-2">
                  Page {page} of {totalPages}
                </span>
                {page < totalPages && (
                  <Link
                    href={`/${locale}/c/${path.join('/')}?page=${page + 1}`}
                    className="px-3 py-1.5 text-xs font-medium rounded border hover:bg-muted"
                  >
                    Next
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>
      </Container>
    </main>
  );
}
