import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { SearchDocument } from '@shopnetic/contracts';
import { ProductCard } from './product-card';

interface ProductRailProps {
  title: string;
  subtitle?: string;
  products: SearchDocument[];
  locale: string;
  viewAllHref?: string;
}

export function ProductRail({ title, subtitle, products, locale, viewAllHref }: ProductRailProps) {
  if (products.length === 0) {
    return null;
  }

  return (
    <section className="w-full py-6">
      <div className="mb-4 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground sm:text-2xl">{title}</h2>
          {subtitle && <p className="text-sm text-muted-foreground mt-0.5">{subtitle}</p>}
        </div>

        {viewAllHref && (
          <Link
            href={viewAllHref}
            className="group inline-flex items-center text-sm font-semibold text-primary hover:underline shrink-0"
          >
            <span>View all</span>
            <ArrowRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-4">
        {products.slice(0, 8).map((product) => (
          <ProductCard key={product.id} product={product} locale={locale} />
        ))}
      </div>
    </section>
  );
}
