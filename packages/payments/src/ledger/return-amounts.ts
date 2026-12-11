import { LedgerError } from './errors.js';

export type ReturnReasonKindValue = 'seller_fault' | 'changed_mind';

export interface ReturnPreviewParcel {
  shippingMinor: bigint;
  platformShippingDiscountMinor?: bigint;
  sellerShippingDiscountMinor?: bigint;
  shippingTaxMinor: bigint;
}

export interface ReturnPreviewLine {
  /** Quantity being returned in this request. */
  qty: number;
  /** Original ordered quantity on the order line. */
  lineQty: number;
  lineTotalMinor: bigint;
  platformDiscountMinor?: bigint;
  sellerDiscountMinor?: bigint;
  /** Item-only tax for the full order line (excluding shipping tax). */
  itemTaxMinor: bigint;
}

export interface ReturnRefundPreview {
  itemsMinor: bigint;
  itemTaxMinor: bigint;
  shippingMinor: bigint;
  shippingTaxMinor: bigint;
  /** Pickup fee deducted from the buyer refund (changed-mind only; 0 for seller-fault). */
  pickupFeeMinor: bigint;
  totalMinor: bigint;
}

/**
 * Pure return refund preview / amount calculation (plan/47 RT-T7, RT-P2, RT-D3).
 *
 * - Per line: `(lineTotal - platformDiscount - sellerDiscount + itemTax) * qty / lineQty`.
 * - Outbound shipping + shipping tax: refunded ONLY when `reasonKind === 'seller_fault' && isWholeParcel`.
 * - Pickup fee: deducted from the buyer refund ONLY when `reasonKind === 'changed_mind'`, clamped so
 *   `totalMinor` is never negative.
 */
export function returnRefundPreview(
  parcel: ReturnPreviewParcel,
  lines: readonly ReturnPreviewLine[],
  reasonKind: ReturnReasonKindValue,
  isWholeParcel: boolean,
  pickupFeeConfigMinor: bigint,
): ReturnRefundPreview {
  if (pickupFeeConfigMinor < 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Pickup fee must not be negative');
  }
  if (parcel.shippingMinor < 0n || parcel.shippingTaxMinor < 0n) {
    throw new LedgerError('INVALID_AMOUNT', 'Parcel shipping amounts must not be negative');
  }

  let itemsMinor = 0n;
  let itemTaxMinor = 0n;

  for (const l of lines) {
    if (l.qty <= 0 || l.lineQty <= 0 || l.qty > l.lineQty) {
      throw new LedgerError('INVALID_AMOUNT', 'Invalid return line quantity');
    }
    const netLineItems =
      l.lineTotalMinor - (l.platformDiscountMinor ?? 0n) - (l.sellerDiscountMinor ?? 0n);
    if (netLineItems < 0n || l.itemTaxMinor < 0n) {
      throw new LedgerError('INVALID_AMOUNT', 'Line amounts must not be negative');
    }
    if (l.qty === l.lineQty) {
      itemsMinor += netLineItems;
      itemTaxMinor += l.itemTaxMinor;
    } else {
      itemsMinor += (netLineItems * BigInt(l.qty)) / BigInt(l.lineQty);
      itemTaxMinor += (l.itemTaxMinor * BigInt(l.qty)) / BigInt(l.lineQty);
    }
  }

  const netShipping =
    parcel.shippingMinor -
    (parcel.platformShippingDiscountMinor ?? 0n) -
    (parcel.sellerShippingDiscountMinor ?? 0n);
  const safeNetShipping = netShipping > 0n ? netShipping : 0n;

  const refundShipping = reasonKind === 'seller_fault' && isWholeParcel;
  const shippingMinor = refundShipping ? safeNetShipping : 0n;
  const shippingTaxMinor = refundShipping ? parcel.shippingTaxMinor : 0n;

  const rawTotal = itemsMinor + itemTaxMinor + shippingMinor + shippingTaxMinor;
  const appliedPickupFee =
    reasonKind === 'changed_mind'
      ? rawTotal > pickupFeeConfigMinor
        ? pickupFeeConfigMinor
        : rawTotal
      : 0n;
  const totalMinor = rawTotal - appliedPickupFee;

  return {
    itemsMinor,
    itemTaxMinor,
    shippingMinor,
    shippingTaxMinor,
    pickupFeeMinor: appliedPickupFee,
    totalMinor,
  };
}
