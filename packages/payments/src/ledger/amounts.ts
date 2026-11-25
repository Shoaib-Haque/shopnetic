import { LedgerError } from './errors.js';

/** Money of one parcel, as saved on its sub-order. */
export interface ParcelAmounts {
  itemsMinor: bigint;
  shippingMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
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
  if (itemsMinor <= 0n || shippingMinor < 0n || taxMinor < 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Parcel amounts must not be negative, items above 0');
  }
  if (itemsMinor + shippingMinor + taxMinor !== totalMinor) {
    throw new LedgerError('INVALID_AMOUNT', 'Parcel total is not items + shipping + tax');
  }
}

/**
 * Splits a parcel's tax into items and shipping: items tax = tax x items / (items + shipping),
 * rounded half-up; shipping gets the rest (plan/42 section 4, OL-D25).
 * `order_line.tax_minor` cannot be used: it also contains the shipping tax.
 */
export function splitTax(amounts: ParcelAmounts): {
  itemsTaxMinor: bigint;
  shippingTaxMinor: bigint;
} {
  assertParcelAmounts(amounts);
  const base = amounts.itemsMinor + amounts.shippingMinor;
  const itemsTaxMinor = (2n * amounts.taxMinor * amounts.itemsMinor + base) / (2n * base);
  return { itemsTaxMinor, shippingTaxMinor: amounts.taxMinor - itemsTaxMinor };
}

/** What the buyer gets back. Refused at the door: the platform keeps shipping and its tax. */
export function refundAmounts(amounts: ParcelAmounts, kind: RefundKind): RefundAmounts {
  assertParcelAmounts(amounts);
  if (kind === 'full') return { ...amounts };
  const { itemsTaxMinor } = splitTax(amounts);
  return {
    itemsMinor: amounts.itemsMinor,
    shippingMinor: 0n,
    taxMinor: itemsTaxMinor,
    totalMinor: amounts.itemsMinor + itemsTaxMinor,
  };
}
