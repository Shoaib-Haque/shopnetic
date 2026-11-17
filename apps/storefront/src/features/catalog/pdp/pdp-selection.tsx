'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { StorefrontProductDetail, StorefrontVariant } from '@shopnetic/contracts';
import { resolveGallery } from './variant-model';

interface PdpSelectionValue {
  product: StorefrontProductDetail;
  locale: string;
  variant: StorefrontVariant | undefined;
  gallery: ReturnType<typeof resolveGallery>;
  /** URL of this page with `?v=<id>` — real links, so the picker works without JS. */
  hrefFor: (variantId: string) => string;
  select: (variantId: string) => void;
}

const PdpSelectionContext = createContext<PdpSelectionValue | null>(null);

export function usePdpSelection(): PdpSelectionValue {
  const ctx = useContext(PdpSelectionContext);
  if (!ctx) throw new Error('usePdpSelection must be used inside <PdpSelectionProvider>');
  return ctx;
}

interface PdpSelectionProviderProps {
  product: StorefrontProductDetail;
  locale: string;
  /** Resolved on the server from `?v=` (or the default) — first paint is already correct. */
  initialVariantId: string | null;
  children: ReactNode;
}

/**
 * Holds the selected variant for the gallery, picker and buy box. The product
 * (all variants + media) is serialized once here; switching variants is pure
 * client state plus a `history.replaceState` to `?v=` — no server round-trip,
 * no extra history entry (plan/28 section 2).
 */
export function PdpSelectionProvider({
  product,
  locale,
  initialVariantId,
  children,
}: PdpSelectionProviderProps) {
  const [variantId, setVariantId] = useState(initialVariantId);
  const variant = product.variants.find((v) => v.id === variantId) ?? product.variants[0];
  const basePath = `/${locale}/p/${product.slug}`;

  const hrefFor = useCallback(
    (id: string) => `${basePath}?v=${encodeURIComponent(id)}`,
    [basePath],
  );

  const select = useCallback(
    (id: string) => {
      setVariantId(id);
      window.history.replaceState(window.history.state, '', hrefFor(id));
    },
    [hrefFor],
  );

  const gallery = useMemo(() => resolveGallery(product.media, variant), [product.media, variant]);

  const value = useMemo(
    () => ({ product, locale, variant, gallery, hrefFor, select }),
    [product, locale, variant, gallery, hrefFor, select],
  );

  return <PdpSelectionContext.Provider value={value}>{children}</PdpSelectionContext.Provider>;
}
