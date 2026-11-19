export interface SaleWindowOffer<T extends bigint | number = bigint | number> {
  salePriceMinor?: T | null | undefined;
  saleStartsAt?: Date | string | null | undefined;
  saleEndsAt?: Date | string | null | undefined;
}

/**
 * Evaluates whether an offer's promotional sale price is currently active.
 *
 * Window rule:
 * - started = !startsAt || startsAt <= now
 * - notEnded = !endsAt || endsAt >= now
 * Returns `salePriceMinor` if active, otherwise `null`.
 */
export function activeSalePriceMinor<T extends bigint | number>(
  offer: SaleWindowOffer<T>,
  now: Date = new Date(),
): T | null {
  if (offer.salePriceMinor == null) {
    return null;
  }

  const startsAt =
    offer.saleStartsAt instanceof Date
      ? offer.saleStartsAt
      : typeof offer.saleStartsAt === 'string'
        ? new Date(offer.saleStartsAt)
        : null;

  const endsAt =
    offer.saleEndsAt instanceof Date
      ? offer.saleEndsAt
      : typeof offer.saleEndsAt === 'string'
        ? new Date(offer.saleEndsAt)
        : null;

  const started = !startsAt || startsAt.getTime() <= now.getTime();
  const notEnded = !endsAt || endsAt.getTime() >= now.getTime();

  return started && notEnded ? offer.salePriceMinor : null;
}

export interface PriceableOffer<T extends bigint | number = bigint | number>
  extends SaleWindowOffer<T> {
  priceMinor: T;
}

/**
 * Returns the effective price for an offer:
 * if an active promotional sale price applies, returns `salePriceMinor`, otherwise `priceMinor`.
 */
export function effectivePriceMinor<T extends bigint | number>(
  offer: PriceableOffer<T>,
  now: Date = new Date(),
): T {
  const sale = activeSalePriceMinor(offer, now);
  return sale !== null ? sale : offer.priceMinor;
}
