import Link from 'next/link';

interface StorefrontFooterProps {
  locale: string;
}

export function StorefrontFooter({ locale }: StorefrontFooterProps) {
  return (
    <footer className="w-full border-t border-border/60 bg-muted/30 py-12 text-muted-foreground">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-4">
          <div>
            <h3 className="text-sm font-semibold text-foreground tracking-wider uppercase mb-3">
              Shopnetic
            </h3>
            <p className="text-xs leading-relaxed max-w-xs">
              Amazon-style multi-vendor e-commerce marketplace powered by Next.js App Router,
              NestJS, and Meilisearch.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground tracking-wider uppercase mb-3">
              Explore
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <Link
                  href={`/${locale}/search`}
                  className="hover:text-foreground transition-colors"
                >
                  All Products
                </Link>
              </li>
              <li>
                <Link href={`/${locale}`} className="hover:text-foreground transition-colors">
                  New Arrivals
                </Link>
              </li>
              <li>
                <Link href={`/${locale}`} className="hover:text-foreground transition-colors">
                  Featured Deals
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground tracking-wider uppercase mb-3">
              Sellers
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href="http://localhost:3001"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-foreground transition-colors font-medium text-primary"
                >
                  Seller Central →
                </a>
              </li>
              <li>
                <span className="text-muted-foreground/80">Sell on Shopnetic</span>
              </li>
              <li>
                <span className="text-muted-foreground/80">Fulfillment & Shipping</span>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-foreground tracking-wider uppercase mb-3">
              Platform
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <a
                  href="http://localhost:3002"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-foreground transition-colors"
                >
                  Staff Administration
                </a>
              </li>
              <li>
                <span className="text-muted-foreground/80">System Health: Operational</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-8 border-t border-border/40 pt-6 flex flex-col sm:flex-row items-center justify-between text-xs gap-4">
          <p>© {new Date().getFullYear()} Shopnetic Inc. All rights reserved.</p>
          <p className="text-[11px] text-muted-foreground/70">
            Engineered for high concurrency, modular boundaries, and strict multi-plane RBAC.
          </p>
        </div>
      </div>
    </footer>
  );
}
