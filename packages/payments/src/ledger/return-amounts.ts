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

export interface ReturnTaxLine {
  id: string;
  /** Gross line amount (unit price x qty), the base checkout used to spread shipping tax. */
  lineTotalMinor: bigint;
  /** Net of the line's discounts; used only for the proportional split without Stripe Tax. */
  netItemsMinor: bigint;
  /** `order_line.tax_minor`: with Stripe Tax this is the line's own tax plus its shipping-tax share. */
  taxMinor: bigint;
}

/**
 * Item-only tax per order line (plan/47 RT-T7, plan/33 TX-T9).
 *
 * With Stripe Tax (`hasProviderTax`), checkout stores each line's own tax plus a share of the
 * parcel's shipping tax, spread by gross line amount, the last line (by id = creation order) taking
 * the remainder (`parcelLineTaxes`). The item tax of a line is therefore its stored tax minus that
 * same share, so a parcel with differently taxed lines (e.g. NY clothing exempt + general goods)
 * refunds each line's real tax. Without a provider, line tax is a proportional split anyway: the
 * parcel's item tax is spread by net line amount, the last line taking the remainder.
 */
export function returnLineItemTaxes(
  parcel: { itemsSubtotalMinor: bigint; itemsTaxMinor: bigint; shippingTaxMinor: bigint },
  lines: readonly ReturnTaxLine[],
  hasProviderTax: boolean,
): Map<string, bigint> {
  const ordered = [...lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, bigint>();
  if (hasProviderTax) {
    let usedShippingTax = 0n;
    ordered.forEach((l, i) => {
      const share =
        i === ordered.length - 1
          ? parcel.shippingTaxMinor - usedShippingTax
          : parcel.itemsSubtotalMinor > 0n
            ? (l.lineTotalMinor * parcel.shippingTaxMinor) / parcel.itemsSubtotalMinor
            : 0n;
      usedShippingTax += share;
      const own = l.taxMinor - share;
      out.set(l.id, own > 0n ? own : 0n);
    });
    return out;
  }
  const totalNet = ordered.reduce((s, l) => s + (l.netItemsMinor > 0n ? l.netItemsMinor : 0n), 0n);
  let allocated = 0n;
  ordered.forEach((l, i) => {
    const net = l.netItemsMinor > 0n ? l.netItemsMinor : 0n;
    const t =
      i === ordered.length - 1
        ? parcel.itemsTaxMinor - allocated
        : totalNet > 0n
          ? (parcel.itemsTaxMinor * net) / totalNet
          : 0n;
    allocated += t;
    out.set(l.id, t > 0n ? t : 0n);
  });
  return out;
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

// ─── RT3: the real refund of an accepted return (plan/47 RT-T7, RT-T9, RT-T11, RT-D13) ─────────

/** Admin fee kept from the commission given back: 20 % of it, at most $5.00 per item (RT-D13). */
export const RETURN_ADMIN_FEE_BPS = 2000n;
export const RETURN_ADMIN_FEE_CAP_PER_ITEM_MINOR = 500n;

export function returnAdminFee(commissionMinor: bigint, qty: number): bigint {
  if (commissionMinor <= 0n || qty <= 0) return 0n;
  const pct = (commissionMinor * RETURN_ADMIN_FEE_BPS) / 10_000n;
  const cap = RETURN_ADMIN_FEE_CAP_PER_ITEM_MINOR * BigInt(qty);
  return pct < cap ? pct : cap;
}

/**
 * The saved parcel commission spread over its lines by seller base (line total − seller
 * discount), the last line by id taking the remainder, like the tax split.
 */
export function lineCommissionShares(
  commissionMinor: bigint,
  lines: readonly { id: string; lineTotalMinor: bigint; sellerDiscountMinor: bigint }[],
): Map<string, bigint> {
  const ordered = [...lines].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const base = (l: { lineTotalMinor: bigint; sellerDiscountMinor: bigint }): bigint => {
    const b = l.lineTotalMinor - l.sellerDiscountMinor;
    return b > 0n ? b : 0n;
  };
  const total = ordered.reduce((s, l) => s + base(l), 0n);
  const out = new Map<string, bigint>();
  let used = 0n;
  ordered.forEach((l, i) => {
    const share =
      i === ordered.length - 1
        ? commissionMinor - used
        : total > 0n
          ? (commissionMinor * base(l)) / total
          : 0n;
    used += share;
    out.set(l.id, share);
  });
  return out;
}

/** Part of `total` for units `from+1 .. from+qty` of `lineQty`, so all parts add up to `total`. */
function unitsPart(total: bigint, from: number, qty: number, lineQty: number): bigint {
  const q = BigInt(lineQty);
  return (total * BigInt(from + qty)) / q - (total * BigInt(from)) / q;
}

export interface ReturnRefundLineInput {
  orderLineId: string;
  /** Accepted quantity of this return. */
  qty: number;
  /** Units of this order line already covered by earlier return refunds. */
  alreadyQty: number;
  lineQty: number;
  lineTotalMinor: bigint;
  platformDiscountMinor: bigint;
  sellerDiscountMinor: bigint;
  /** Item-only tax of the whole line (`returnLineItemTaxes`). */
  itemTaxMinor: bigint;
  /** The line's share of the parcel commission (`lineCommissionShares`). */
  commissionMinor: bigint;
}

export interface ReturnRefundParcelInput {
  shippingMinor: bigint;
  platformShippingDiscountMinor: bigint;
  sellerShippingDiscountMinor: bigint;
  shippingTaxMinor: bigint;
  /** Parcel platform discount (points included) and the points part of it. */
  platformDiscountMinor: bigint;
  pointsDiscountMinor: bigint;
  /** Sums over earlier return refunds of this parcel. */
  platformAlreadyMinor: bigint;
  pointsAlreadyMinor: bigint;
}

export interface ReturnRefundLineAmounts {
  orderLineId: string;
  qty: number;
  /** Gross price of the returned units (for the tax reversal). */
  grossMinor: bigint;
  /** What the buyer paid for them before tax (after every discount). */
  itemsMinor: bigint;
  /** Platform-paid discount on them (points included). */
  platformMinor: bigint;
  taxMinor: bigint;
  /** Commission of the returned units before the admin fee. */
  commissionMinor: bigint;
  adminFeeMinor: bigint;
}

export interface ReturnRefundAmounts {
  lines: ReturnRefundLineAmounts[];
  itemsMinor: bigint;
  itemTaxMinor: bigint;
  /** Outbound shipping the buyer paid (after shipping discounts), RT-P2. */
  shippingMinor: bigint;
  shippingTaxMinor: bigint;
  /** Shipping parts when shipping is refunded (0 otherwise). */
  shippingGrossMinor: bigint;
  platformShippingDiscountMinor: bigint;
  sellerShippingDiscountMinor: bigint;
  /** Return pickup kept from the buyer's refund (changed-mind). */
  buyerPickupFeeMinor: bigint;
  /** Return pickup charged to the seller (seller-fault). */
  sellerPickupFeeMinor: bigint;
  platformDiscountMinor: bigint;
  pointsMinor: bigint;
  commissionMinor: bigint;
  adminFeeMinor: bigint;
  /** Commission given back to the seller: commission − admin fee. */
  commissionBackMinor: bigint;
  /** Refund to the buyer. */
  totalMinor: bigint;
}

/**
 * The refund of an accepted return (RT-T7) with its ledger parts (RT-T9, RT-T11). Amounts of
 * partial lines are taken unit by unit from the line total (`unitsPart`), so several returns of
 * one line add up to exactly the line. Shipping per RT-P2: seller-fault and this return takes
 * every unit of the parcel. Pickup fee: changed-mind → off the refund (never below 0);
 * seller-fault → charged to the seller.
 */
export function returnRefundAmounts(
  parcel: ReturnRefundParcelInput,
  lines: readonly ReturnRefundLineInput[],
  reasonKind: ReturnReasonKindValue,
  isWholeParcel: boolean,
  pickupFeeMinor: bigint,
  /** `false`: the seller gets the whole commission back, as for a cancelled order (plan/50 SH3). */
  withAdminFee = true,
): ReturnRefundAmounts {
  if (pickupFeeMinor < 0n)
    throw new LedgerError('INVALID_AMOUNT', 'Pickup fee must not be negative');
  const out: ReturnRefundLineAmounts[] = [];
  for (const l of lines) {
    if (l.qty <= 0 || l.alreadyQty < 0 || l.alreadyQty + l.qty > l.lineQty) {
      throw new LedgerError('INVALID_AMOUNT', 'Invalid return line quantity');
    }
    const net = l.lineTotalMinor - l.platformDiscountMinor - l.sellerDiscountMinor;
    if (net < 0n || l.itemTaxMinor < 0n || l.commissionMinor < 0n) {
      throw new LedgerError('INVALID_AMOUNT', 'Line amounts must not be negative');
    }
    const commissionMinor = unitsPart(l.commissionMinor, l.alreadyQty, l.qty, l.lineQty);
    out.push({
      orderLineId: l.orderLineId,
      qty: l.qty,
      grossMinor: unitsPart(l.lineTotalMinor, l.alreadyQty, l.qty, l.lineQty),
      itemsMinor: unitsPart(net, l.alreadyQty, l.qty, l.lineQty),
      platformMinor: unitsPart(l.platformDiscountMinor, l.alreadyQty, l.qty, l.lineQty),
      taxMinor: unitsPart(l.itemTaxMinor, l.alreadyQty, l.qty, l.lineQty),
      commissionMinor,
      adminFeeMinor: withAdminFee ? returnAdminFee(commissionMinor, l.qty) : 0n,
    });
  }
  const sum = (pick: (l: ReturnRefundLineAmounts) => bigint): bigint =>
    out.reduce((s, l) => s + pick(l), 0n);
  const itemsMinor = sum((l) => l.itemsMinor);
  const itemTaxMinor = sum((l) => l.taxMinor);
  const platformDiscountMinor = sum((l) => l.platformMinor);
  const commissionMinor = sum((l) => l.commissionMinor);
  const adminFeeMinor = sum((l) => l.adminFeeMinor);

  // Points are part of the platform discount; they come back in the same share.
  let pointsMinor = 0n;
  if (parcel.platformDiscountMinor > 0n && parcel.pointsDiscountMinor > 0n) {
    const target =
      (parcel.pointsDiscountMinor * (parcel.platformAlreadyMinor + platformDiscountMinor)) /
      parcel.platformDiscountMinor;
    const left = parcel.pointsDiscountMinor - parcel.pointsAlreadyMinor;
    const want = target - parcel.pointsAlreadyMinor;
    pointsMinor = want < 0n ? 0n : want > left ? left : want;
    if (pointsMinor > platformDiscountMinor) pointsMinor = platformDiscountMinor;
  }

  const refundShipping = reasonKind === 'seller_fault' && isWholeParcel;
  const shippingGrossMinor = refundShipping ? parcel.shippingMinor : 0n;
  const platformShippingDiscountMinor = refundShipping ? parcel.platformShippingDiscountMinor : 0n;
  const sellerShippingDiscountMinor = refundShipping ? parcel.sellerShippingDiscountMinor : 0n;
  const netShipping =
    shippingGrossMinor - platformShippingDiscountMinor - sellerShippingDiscountMinor;
  const shippingMinor = netShipping > 0n ? netShipping : 0n;
  const shippingTaxMinor = refundShipping ? parcel.shippingTaxMinor : 0n;

  const raw = itemsMinor + itemTaxMinor + shippingMinor + shippingTaxMinor;
  const buyerPickupFeeMinor =
    reasonKind === 'changed_mind' ? (raw > pickupFeeMinor ? pickupFeeMinor : raw) : 0n;
  const sellerPickupFeeMinor = reasonKind === 'seller_fault' ? pickupFeeMinor : 0n;

  return {
    lines: out,
    itemsMinor,
    itemTaxMinor,
    shippingMinor,
    shippingTaxMinor,
    shippingGrossMinor,
    platformShippingDiscountMinor,
    sellerShippingDiscountMinor,
    buyerPickupFeeMinor,
    sellerPickupFeeMinor,
    platformDiscountMinor,
    pointsMinor,
    commissionMinor,
    adminFeeMinor,
    commissionBackMinor: commissionMinor - adminFeeMinor,
    totalMinor: raw - buyerPickupFeeMinor,
  };
}
