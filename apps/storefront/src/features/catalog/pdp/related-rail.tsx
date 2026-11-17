import { searchProducts } from '@/features/catalog/api';
import { ProductRail } from '@/features/catalog/components/product-rail';

const RELATED_LIMIT = 12;

interface RelatedRailProps {
  locale: string;
  productId: string;
  categorySlug: string;
  title: string;
  viewAllHref: string;
}

/**
 * "More in <category>" — other products from the same leaf category. A failed
 * or empty search renders nothing; the PDP itself is unaffected (plan/28 section 2).
 */
export async function RelatedRail({
  locale,
  productId,
  categorySlug,
  title,
  viewAllHref,
}: RelatedRailProps) {
  const result = await searchProducts({ categoryPath: categorySlug, limit: RELATED_LIMIT + 1 });
  const products = (result?.hits ?? [])
    .filter((p) => p.productId !== productId)
    .slice(0, RELATED_LIMIT);
  return (
    <ProductRail title={title} products={products} locale={locale} viewAllHref={viewAllHref} />
  );
}
