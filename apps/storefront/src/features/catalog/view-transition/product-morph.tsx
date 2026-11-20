import { ViewTransition, type ReactNode } from 'react';

/** CSS-ident-safe shared name for one product's image on cards and the PDP stage. */
export function viewTransitionName(slug: string): string {
  return `product-${slug.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/**
 * Card ⇄ PDP image morph (plan/40 section 6.1) with React's `<ViewTransition>`:
 * Next route navigations are transitions, so a card image and the PDP stage
 * image with the same name morph forward and back with no config. `share` +
 * `default="none"`: only the pair morphs; unrelated transitions don't animate it.
 *
 * Names must be unique on a page, so pass `enabled` only where a product can
 * appear once (listing grid, PDP related rail) — never on home, whose rails
 * can repeat a product. Unsupported browsers / no ViewTransition export
 * (plain React in unit tests): children render unchanged.
 */
export function ProductMorph({
  slug,
  enabled = true,
  children,
}: {
  slug: string;
  enabled?: boolean;
  children: ReactNode;
}) {
  if (!enabled || !ViewTransition) return <>{children}</>;
  return (
    <ViewTransition name={viewTransitionName(slug)} share="morph" default="none">
      {children}
    </ViewTransition>
  );
}
