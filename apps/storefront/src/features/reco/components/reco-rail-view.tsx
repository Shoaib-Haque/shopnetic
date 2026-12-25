import type { ReactNode } from 'react';
import type { RecoRailItem, RecoSurface, SearchDocument } from '@shopnetic/contracts';
import { ProductCard } from '@/features/catalog/components/product-card';
import { ProductRailFrame } from '@/features/catalog/components/product-rail-frame';
import { AisleProductTile } from '@/features/redesign/components/aisle-product-tile';
import { AisleRail } from '@/features/redesign/components/aisle-rail';
import { RailTracker } from './rail-tracker';

export interface RecoRailLabels {
  title: string;
  prev: string;
  next: string;
}

interface RecoRailViewProps {
  item: RecoRailItem;
  surface: RecoSurface;
  locale: string;
  labels: RecoRailLabels;
  /** Under each card (the cart's "Add to cart"); browser-rendered rails only. */
  action?: (product: SearchDocument) => ReactNode;
  /** `band` on the home page (plan/40 section 5.2), `card` elsewhere. */
  variant?: 'card' | 'band';
  /** The redesign (plan/54): a row of colour tiles. */
  aisles?: boolean;
}

/**
 * plan/52 RC3: one suggestion rail (title, cards, tracking). Not async and hook-free, so a server
 * page streams it and a browser island renders the same thing.
 */
export function RecoRailView({
  item,
  surface,
  locale,
  labels,
  action,
  variant = 'card',
  aisles = false,
}: RecoRailViewProps) {
  const products = item.products.map((p) => ({ productId: p.productId, slug: p.slug }));
  if (aisles) {
    return (
      <RailTracker rail={item.rail} surface={surface} products={products}>
        <AisleRail title={labels.title} prevLabel={labels.prev} nextLabel={labels.next}>
          {item.products.map((product) => (
            <AisleProductTile key={product.id} product={product} locale={locale} />
          ))}
        </AisleRail>
      </RailTracker>
    );
  }
  return (
    <RailTracker rail={item.rail} surface={surface} products={products}>
      <ProductRailFrame
        variant={variant}
        title={labels.title}
        prevLabel={labels.prev}
        nextLabel={labels.next}
      >
        {item.products.map((product) =>
          action ? (
            <div key={product.id} className="flex h-full flex-col gap-2">
              <div className="flex-1">
                <ProductCard product={product} locale={locale} />
              </div>
              {action(product)}
            </div>
          ) : (
            <ProductCard key={product.id} product={product} locale={locale} />
          ),
        )}
      </ProductRailFrame>
    </RailTracker>
  );
}
