import { LedgerError } from './errors.js';

/** Money of one parcel, as saved on its sub-order. */
export interface ParcelAmounts {
  itemsMinor: bigint;
  platformDiscountMinor?: bigint;
  /** Part of `platformDiscountMinor` paid with points (plan/34 LP6). */
  pointsDiscountMinor?: bigint;
  sellerDiscountMinor?: bigint;
  shippingMinor: bigint;
  platformShippingDiscountMinor?: bigint;
  sellerShippingDiscountMinor?: bigint;
  taxMinor: bigint;
  /**
   * Shipping part of `taxMinor` from the tax provider (plan/33 TX-T9). Set only for parcels taxed
   * by Stripe Tax; older parcels leave it out and keep the pro-rata split.
   */
  shippingTaxMinor?: bigint | null;
  totalMinor: bigint;
}

/**
 * The shipping tax to pass as `ParcelAmounts.shippingTaxMinor`: only parcels with a Stripe Tax
 * calculation have a real one; others (fake provider, orders before plan/33 TX2) use the split.
 */
export function providerShippingTax(sub: {
  taxCalculationRef: string | null;
  shippingTaxMinor: bigint;
}): bigint | null {
  return sub.taxCalculationRef === null ? null : sub.shippingTaxMinor;
}

export function discountsOf(amounts: ParcelAmounts): {
  platformDiscountMinor: bigint;
  sellerDiscountMinor: bigint;
  platformShippingDiscountMinor: bigint;
  sellerShippingDiscountMinor: bigint;
} {
  return {
    platformDiscountMinor: amounts.platformDiscountMinor ?? 0n,
    sellerDiscountMinor: amounts.sellerDiscountMinor ?? 0n,
    platformShippingDiscountMinor: amounts.platformShippingDiscountMinor ?? 0n,
    sellerShippingDiscountMinor: amounts.sellerShippingDiscountMinor ?? 0n,
  };
}

export type RefundKind = 'full' | 'buyer_refused';

export interface RefundAmounts {
  itemsMinor: bigint;
  shippingMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
}

export function assertParcelAmounts(amounts: ParcelAmounts): void {
  const { itemsMinor, shippingMinor, taxMinor, totalMinor } = amounts;
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  if (
    itemsMinor <= 0n ||
    shippingMinor < 0n ||
    taxMinor < 0n ||
    platformDiscountMinor < 0n ||
    sellerDiscountMinor < 0n ||
    platformShippingDiscountMinor < 0n ||
    sellerShippingDiscountMinor < 0n
  ) {
    throw new LedgerError('INVALID_AMOUNT', 'Parcel amounts must not be negative, items above 0');
  }
  const shippingTaxMinor = amounts.shippingTaxMinor ?? null;
  if (shippingTaxMinor !== null && (shippingTaxMinor < 0n || shippingTaxMinor > taxMinor)) {
    throw new LedgerError('INVALID_AMOUNT', 'Shipping tax must be between 0 and the parcel tax');
  }
  const pointsDiscountMinor = amounts.pointsDiscountMinor ?? 0n;
  if (pointsDiscountMinor < 0n || pointsDiscountMinor > platformDiscountMinor) {
    throw new LedgerError(
      'INVALID_AMOUNT',
      'Points discount must be part of the platform discount',
    );
  }
  if (platformDiscountMinor + sellerDiscountMinor > itemsMinor) {
    throw new LedgerError('INVALID_AMOUNT', 'Parcel discounts cannot exceed items amount');
  }
  if (platformShippingDiscountMinor + sellerShippingDiscountMinor > shippingMinor) {
    throw new LedgerError(
      'INVALID_AMOUNT',
      'Parcel shipping discounts cannot exceed shipping amount',
    );
  }
  if (
    itemsMinor -
      platformDiscountMinor -
      sellerDiscountMinor +
      shippingMinor -
      platformShippingDiscountMinor -
      sellerShippingDiscountMinor +
      taxMinor !==
    totalMinor
  ) {
    throw new LedgerError(
      'INVALID_AMOUNT',
      'Parcel total is not items - discounts + shipping - shipping discounts + tax',
    );
  }
}

/**
 * Splits a parcel's tax into items and shipping. When the provider gave the shipping tax
 * (`shippingTaxMinor`, plan/33 TX-T9) that number is used. Otherwise items tax =
 * tax x discountedItems / (discountedItems + discountedShipping), rounded half-up; shipping gets
 * the rest (plan/42 section 4, OL-D25, plan/34 S7).
 * `order_line.tax_minor` cannot be used: it also contains the shipping tax.
 */
export function splitTax(amounts: ParcelAmounts): {
  itemsTaxMinor: bigint;
  shippingTaxMinor: bigint;
} {
  assertParcelAmounts(amounts);
  const knownShippingTax = amounts.shippingTaxMinor ?? null;
  if (knownShippingTax !== null) {
    return {
      itemsTaxMinor: amounts.taxMinor - knownShippingTax,
      shippingTaxMinor: knownShippingTax,
    };
  }
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  const discountedItemsMinor = amounts.itemsMinor - platformDiscountMinor - sellerDiscountMinor;
  const discountedShippingMinor =
    amounts.shippingMinor - platformShippingDiscountMinor - sellerShippingDiscountMinor;
  const base = discountedItemsMinor + discountedShippingMinor;
  if (base === 0n) {
    return { itemsTaxMinor: 0n, shippingTaxMinor: amounts.taxMinor };
  }
  const itemsTaxMinor = (2n * amounts.taxMinor * discountedItemsMinor + base) / (2n * base);
  return { itemsTaxMinor, shippingTaxMinor: amounts.taxMinor - itemsTaxMinor };
}

/** What the buyer gets back. Refused at the door: the platform keeps shipping and its tax. */
export function refundAmounts(amounts: ParcelAmounts, kind: RefundKind): RefundAmounts {
  assertParcelAmounts(amounts);
  const {
    platformDiscountMinor,
    sellerDiscountMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
  } = discountsOf(amounts);
  const discountedItemsMinor = amounts.itemsMinor - platformDiscountMinor - sellerDiscountMinor;
  const discountedShippingMinor =
    amounts.shippingMinor - platformShippingDiscountMinor - sellerShippingDiscountMinor;
  if (kind === 'full') {
    return {
      itemsMinor: discountedItemsMinor,
      shippingMinor: discountedShippingMinor,
      taxMinor: amounts.taxMinor,
      totalMinor: amounts.totalMinor,
    };
  }
  const { itemsTaxMinor } = splitTax(amounts);
  return {
    itemsMinor: discountedItemsMinor,
    shippingMinor: 0n,
    taxMinor: itemsTaxMinor,
    totalMinor: discountedItemsMinor + itemsTaxMinor,
  };
}
