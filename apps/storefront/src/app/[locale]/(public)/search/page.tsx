import type { Metadata } from 'next';
import { Container } from '@/components/layout/container';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { PackageOpen } from 'lucide-react';
import { searchProducts } from '@/features/catalog/api';
import { ProductCard } from '@/features/catalog/components/product-card';
import { FacetSidebar } from '@/features/catalog/components/facet-sidebar';
import { SortSelect } from '@/features/catalog/components/sort-select';
import type { SearchSortBy } from '@shopnetic/contracts';

interface Props {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    brandIds?: string | string[];
    categoryId?: string;
    categoryPath?: string;
    minPrice?: string;
    maxPrice?: string;
    inStockOnly?: string;
    sortBy?: string;
    page?: string;
  }>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params;
  const { q } = await searchParams;

  const title = q ? `Search: “${q}” — Shopnetic` : `Search Products — Shopnetic`;
  return {
    title,
    description: `Discover products and deals on Shopnetic marketplace.`,
    robots: {
      index: false,
      follow: true,
    },
    alternates: {
      canonical: `/${locale}/search`,
    },
  };
}

export default async function SearchPage({ params, searchParams }: Props) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('catalog');
  const sp = await searchParams;

  const q = sp.q?.trim() || '';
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

  const searchResult = await searchProducts({
    q: q || undefined,
    categoryId: sp.categoryId,
    categoryPath: sp.categoryPath,
    brandIds,
    minPrice,
    maxPrice,
    inStockOnly,
    sortBy,
    page,
    limit,
  });

  const hits = searchResult?.hits ?? [];
  const totalHits = searchResult?.totalHits ?? 0;
  const totalPages = searchResult?.totalPages ?? 1;

  return (
    <main>
      <Container className="flex flex-col gap-6 py-6 bg-background">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b pb-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
              {q ? t('search.resultsTitle', { q }) : 'All Products'}
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              {t('search.resultsCount', { count: totalHits })}
            </p>
          </div>

          <SortSelect />
        </div>

        {/* Main Browse Layout */}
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

          {/* Product Grid */}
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
                {q && (
                  <div className="pt-2">
                    <Link
                      href={`/${locale}/search`}
                      className="inline-flex items-center text-xs font-semibold text-primary hover:underline"
                    >
                      Browse all products →
                    </Link>
                  </div>
                )}
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-4 border-t">
                {page > 1 && (
                  <Link
                    href={`/${locale}/search?page=${page - 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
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
                    href={`/${locale}/search?page=${page + 1}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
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
