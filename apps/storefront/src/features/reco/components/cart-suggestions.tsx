'use client';

import { useEffect } from 'react';
import { RECO_EXCLUDE_MAX, type SearchDocument } from '@shopnetic/contracts';
import { AISLE_CART_UPDATED_EVENT } from '@/features/redesign/components/aisle-quick-add';
import { ClientRecoRails } from './client-reco-rails';
import { RailAddButton } from './rail-add-button';

interface CartSuggestionsProps {
  /** The cart's lines; the rail leaves their products out and follows them (B1). */
  variantIds: readonly string[];
  locale: string;
  /** Reload the cart after an add, so the line shows and the rail drops the product. */
  onAdded: () => Promise<void> | void;
  disabled?: boolean;
  /** The redesign (plan/54): colour tiles, whose own plus button adds. */
  aisles?: boolean;
}

/** plan/52 RC-T34: "You may also like" under the cart lines, each card with "Add to cart". */
export function CartSuggestions({
  variantIds,
  locale,
  onAdded,
  disabled,
  aisles = false,
}: CartSuggestionsProps) {
  const ids = [...new Set(variantIds)].sort().slice(0, RECO_EXCLUDE_MAX);

  // A tile only announces that it added something; the cart page has to fetch its new line.
  useEffect(() => {
    if (!aisles) return;
    const reload = () => void onAdded();
    window.addEventListener(AISLE_CART_UPDATED_EVENT, reload);
    return () => window.removeEventListener(AISLE_CART_UPDATED_EVENT, reload);
  }, [aisles, onAdded]);

  return (
    <ClientRecoRails
      query={{ surface: 'cart', variantIds: ids }}
      locale={locale}
      className={aisles ? 'aisle-inset' : 'mt-8 space-y-6'}
      aisles={aisles}
      {...(aisles
        ? {}
        : {
            action: (product: SearchDocument) => (
              <RailAddButton product={product} onAdded={onAdded} disabled={disabled ?? false} />
            ),
          })}
    />
  );
}
