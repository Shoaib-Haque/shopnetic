'use client';

import { RECO_EXCLUDE_MAX } from '@shopnetic/contracts';
import { ClientRecoRails } from './client-reco-rails';
import { RailAddButton } from './rail-add-button';

interface CartSuggestionsProps {
  /** The cart's lines; the rail leaves their products out and follows them (B1). */
  variantIds: readonly string[];
  locale: string;
  /** Reload the cart after an add, so the line shows and the rail drops the product. */
  onAdded: () => Promise<void> | void;
  disabled?: boolean;
}

/** plan/52 RC-T34: "You may also like" under the cart lines, each card with "Add to cart". */
export function CartSuggestions({ variantIds, locale, onAdded, disabled }: CartSuggestionsProps) {
  const ids = [...new Set(variantIds)].sort().slice(0, RECO_EXCLUDE_MAX);
  return (
    <ClientRecoRails
      query={{ surface: 'cart', variantIds: ids }}
      locale={locale}
      className="mt-8 space-y-6"
      action={(product) => (
        <RailAddButton product={product} onAdded={onAdded} disabled={disabled ?? false} />
      )}
    />
  );
}
