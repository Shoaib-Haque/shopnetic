import type { Offer } from '@shopnetic/contracts';

/** plan/51 DG-P10: one copy of a file per order; other offers have no extra cap. */
export function fileCap(offer: Pick<Offer, 'productKind'>): number {
  return offer.productKind === 'digital_file' ? 1 : Number.POSITIVE_INFINITY;
}
