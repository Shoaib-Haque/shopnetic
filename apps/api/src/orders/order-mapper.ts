import {
  boxNoOf,
  cancelPathOf,
  cancelStatusOf,
  canTransition,
  deliverByDate,
  isLateForBuyer,
  type AddressView,
  type BoxRefund,
  type CancelReason,
  type OrderDetailView,
  type OrderStatus,
  type SubOrderStatus,
  type ActorType,
  type DocumentParcelStatus,
  type DocumentView,
  type ParcelReturnSummary,
  type PaymentMethodType,
  type ProductDepartment,
} from '@shopnetic/contracts';
import { isOrderHeld } from '@shopnetic/payments';
import { isRecord } from '../common/is-record.js';
import { orderBox, type BoxLabelRow, type BoxRow } from './box-view.js';
import { campaignLineView, type CampaignLineSource } from './campaign-line.js';
import { lineTitle } from './line-title.js';

/** A part the buyer could still stop, were it not charged yet (plan/50 SH-T45). */
const BEFORE_PICKUP_STATUSES: ReadonlySet<string> = new Set(['pending', 'confirmed', 'packed']);

export interface OrderDetailSource {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethodType: PaymentMethodType;
  currency: string;
  itemsSubtotalMinor: bigint;
  shippingTotalMinor: bigint;
  taxTotalMinor: bigint;
  discountTotalMinor?: bigint;
  shippingDiscountTotalMinor?: bigint;
  pointsDiscountMinor?: bigint;
  grandTotalMinor: bigint;
  shippingAddress: unknown;
  placedAt: Date;
  /** plan/55: optional for callers that build an order by hand. */
  heldAt?: Date | null;
  holdReleasedAt?: Date | null;
  subOrders: {
    id: string;
    sellerId: string;
    sellerNameSnapshot: string;
    /** plan/47 RT5: the return a replacement parcel was made for. */
    replacementOf?: { returnNumber: string } | null;
    /** plan/51: optional for callers that build a part by hand. */
    kind?: 'physical' | 'digital';
    status: SubOrderStatus;
    itemsSubtotalMinor: bigint;
    shippingMinor: bigint;
    taxMinor: bigint;
    totalMinor: bigint;
    platformDiscountMinor: bigint;
    sellerDiscountMinor: bigint;
    platformShippingDiscountMinor?: bigint;
    sellerShippingDiscountMinor?: bigint;
    pointsDiscountMinor?: bigint;
    /** plan/47 RT4: optional so older callers and fixtures need not set it. */
    walletPaidMinor?: bigint;
    handlingDays: number;
    /** plan/50 SH-T5: null on orders before SH1 and on replacement parcels. */
    daysMax?: number | null;
    shipBy: Date | null;
    confirmedAt: Date | null;
    packedAt: Date | null;
    pickedUpAt: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
    returnedAt: Date | null;
    /** plan/50 SH2: optional so a caller that has just placed the order need not load them. */
    parcels?: BoxRow[];
    cancelledBy: ActorType | null;
    cancelReason: CancelReason | null;
    updatedAt: Date;
    lines: {
      id: string;
      offerId: string;
      variantId: string;
      productId: string;
      titleSnapshot: unknown;
      mediaKey: string | null;
      qty: number;
      unitPriceMinor: bigint;
      listUnitPriceMinor: bigint | null;
      onSale: boolean;
      lineTotalMinor: bigint;
      taxMinor: bigint;
      platformDiscountMinor: bigint;
      sellerDiscountMinor: bigint;
      /** Optional so older callers and fixtures need not set it (defaults to 0). */
      dealDiscountMinor?: bigint;
      volumeBps?: number;
      changedMindReturnable?: boolean;
      campaignEntryId?: string | null;
      campaignPlatformDiscountMinor?: bigint;
      campaignEntry?: CampaignLineSource['campaignEntry'];
    }[];
  }[];
  events: {
    id: string;
    subOrderId: string | null;
    type: string;
    payload: unknown;
    actorType: ActorType | null;
    createdAt: Date;
  }[];
}

/** What only the buyer's own order page knows, per sub-order id. */
export interface BuyerExtras {
  /** Per box. */
  codes: ReadonlyMap<string, string>;
  paymentFailed: ReadonlySet<string>;
  /** Parts that were charged before anything left (a carrier label): no buyer cancel (SH-T45). */
  captured?: ReadonlySet<string>;
  /** The label of each carrier box, for its tracking number (plan/50 SH-T37). */
  labels?: ReadonlyMap<string, BoxLabelRow>;
  refunds: ReadonlyMap<string, { amountMinor: number; done: boolean; walletMinor: number }>;
  /** Per box, when it was refunded by itself (plan/50 SH3). */
  boxRefunds?: ReadonlyMap<string, BoxRefund>;
  /** Sub-orders that may get an A-to-Z dispute now. */
  disputable: ReadonlySet<string>;
  spendTiers?: OrderDetailView['spendTiers'];
  deals?: OrderDetailView['deals'];
  /** Points each delivered parcel earned (plan/34 LP7). */
  pointsEarned?: ReadonlyMap<string, number>;
  /** Documents and status per parcel (plan/46 INV-T14). */
  documents?: ReadonlyMap<
    string,
    { documents: DocumentView[]; documentStatus: DocumentParcelStatus }
  >;
  /** Returns eligibility & existing return requests per parcel (plan/47 RT1). */
  returnEligibility?: ReadonlyMap<
    string,
    { canReturn: boolean; returnWindowEndsAt: string | null }
  >;
  returns?: ReadonlyMap<string, ParcelReturnSummary[]>;
  /** plan/54 SR-P18: by product id. */
  departments?: ReadonlyMap<string, ProductDepartment>;
}
const NO_EXTRAS: BuyerExtras = {
  codes: new Map(),
  paymentFailed: new Set(),
  refunds: new Map(),
  disputable: new Set(),
};

/** The buyer only needs why a visit failed. Everything else (condition, notes) is internal. */
function buyerPayload(type: string, payload: unknown): Record<string, unknown> {
  const boxNo = boxNoOf(payload);
  const box = boxNo === null ? {} : { boxNo };
  if (type !== 'attempt_failed' || !isRecord(payload) || payload['reason'] === undefined)
    return box;
  return { ...box, reason: payload['reason'] };
}

export function toOrderDetailView(
  order: OrderDetailSource,
  extras: BuyerExtras = NO_EXTRAS,
  now: Date = new Date(),
): OrderDetailView {
  const isHeld = isOrderHeld({
    heldAt: order.heldAt ?? null,
    holdReleasedAt: order.holdReleasedAt ?? null,
  });
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    isBeingChecked: isHeld && order.status !== 'cancelled',
    paymentMethodType: order.paymentMethodType,
    currency: 'USD',
    itemsSubtotalMinor: Number(order.itemsSubtotalMinor),
    shippingTotalMinor: Number(order.shippingTotalMinor),
    taxTotalMinor: Number(order.taxTotalMinor),
    discountTotalMinor: Number(order.discountTotalMinor ?? 0n),
    shippingDiscountTotalMinor: Number(order.shippingDiscountTotalMinor ?? 0n),
    pointsDiscountMinor: Number(order.pointsDiscountMinor ?? 0n),
    grandTotalMinor: Number(order.grandTotalMinor),
    walletPaidMinor: order.subOrders.reduce((sum, s) => sum + Number(s.walletPaidMinor ?? 0n), 0),
    // A snapshot written at placement (checkout writes a full AddressView). Not parsed on read on
    // purpose: a field added to the address contract later must not break old order pages.
    shippingAddress: order.shippingAddress as AddressView,
    placedAt: order.placedAt.toISOString(),
    subOrders: order.subOrders.map((s) => {
      const late = !isHeld && isLateForBuyer(s.status, s.shipBy, now);
      const paymentFailed = extras.paymentFailed.has(s.id);
      const boxes = (s.parcels ?? []).map((b) => ({
        ...orderBox(b, {
          by: 'buyer',
          partStatus: s.status,
          now,
          refund: extras.boxRefunds?.get(b.id) ?? null,
          label: extras.labels?.get(b.id) ?? null,
        }),
        deliveryCode: extras.codes.get(b.id) ?? null,
      }));
      const cancelStatus = cancelStatusOf(
        s.status,
        boxes.map((b) => b.status),
      );
      const captured = extras.captured?.has(s.id) ?? false;
      // plan/47 RT5 (review fix): a replacement parcel is free; cancelling it would leave the
      // buyer with neither the item nor a refund, so only staff and the seller can stop it.
      const buyerMayCancel =
        !s.replacementOf &&
        canTransition(cancelStatus, 'cancelled', 'buyer', { late, paymentFailed }).allowed;
      return {
        id: s.id,
        replacementOfReturnNumber: s.replacementOf?.returnNumber ?? null,
        kind: s.kind ?? 'physical',
        sellerId: s.sellerId,
        sellerName: s.sellerNameSnapshot,
        status: s.status,
        itemsSubtotalMinor: Number(s.itemsSubtotalMinor),
        shippingMinor: Number(s.shippingMinor),
        taxMinor: Number(s.taxMinor),
        totalMinor: Number(s.totalMinor),
        platformDiscountMinor: Number(s.platformDiscountMinor ?? 0n),
        sellerDiscountMinor: Number(s.sellerDiscountMinor ?? 0n),
        shippingDiscountMinor: Number(
          (s.platformShippingDiscountMinor ?? 0n) + (s.sellerShippingDiscountMinor ?? 0n),
        ),
        pointsDiscountMinor: Number(s.pointsDiscountMinor ?? 0n),
        walletPaidMinor: Number(s.walletPaidMinor ?? 0n),
        pointsEarned: extras.pointsEarned?.get(s.id) ?? null,
        handlingDays: s.handlingDays,
        shipBy: s.shipBy ? s.shipBy.toISOString() : null,
        deliverBy:
          // plan/55: no date can be promised before the check is done; then the days count anew.
          typeof s.daysMax === 'number' && !isHeld
            ? deliverByDate(order.holdReleasedAt ?? order.placedAt, s.handlingDays, s.daysMax)
            : null,
        confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null,
        packedAt: s.packedAt ? s.packedAt.toISOString() : null,
        pickedUpAt: s.pickedUpAt ? s.pickedUpAt.toISOString() : null,
        deliveredAt: s.deliveredAt ? s.deliveredAt.toISOString() : null,
        cancelledAt: s.cancelledAt ? s.cancelledAt.toISOString() : null,
        returnedAt: s.returnedAt ? s.returnedAt.toISOString() : null,
        cancelledBy: s.cancelledBy,
        cancelReason: s.cancelReason,
        late,
        paymentFailed,
        canCancel: buyerMayCancel && cancelPathOf(captured, 'buyer') !== null,
        // Charged before pickup happens only at a carrier label: say why there is no Cancel.
        paidNoCancel:
          !s.replacementOf &&
          cancelPathOf(captured, 'buyer') === null &&
          BEFORE_PICKUP_STATUSES.has(cancelStatus),
        // plan/51 DG-T16: a digital part can have a case ("faulty or not as described") too.
        canDispute: extras.disputable.has(s.id),
        refund: extras.refunds.get(s.id) ?? null,
        updatedAt: s.updatedAt.toISOString(),
        deliveryCode: boxes.find((b) => b.deliveryCode !== null)?.deliveryCode ?? null,
        boxes,
        documents: extras.documents?.get(s.id)?.documents ?? [],
        documentStatus: extras.documents?.get(s.id)?.documentStatus ?? 'none',
        canReturn:
          s.kind !== 'digital' && (extras.returnEligibility?.get(s.id)?.canReturn ?? false),
        returnWindowEndsAt: extras.returnEligibility?.get(s.id)?.returnWindowEndsAt ?? null,
        returns: extras.returns?.get(s.id) ?? [],
        lines: s.lines.map((l) => {
          return {
            id: l.id,
            offerId: l.offerId,
            variantId: l.variantId,
            productId: l.productId,
            title: lineTitle(l.titleSnapshot),
            mediaKey: l.mediaKey,
            department: extras.departments?.get(l.productId) ?? null,
            qty: l.qty,
            unitPriceMinor: Number(l.unitPriceMinor),
            listUnitPriceMinor: l.listUnitPriceMinor !== null ? Number(l.listUnitPriceMinor) : null,
            onSale: l.onSale,
            lineTotalMinor: Number(l.lineTotalMinor),
            taxMinor: Number(l.taxMinor),
            platformDiscountMinor: Number(l.platformDiscountMinor),
            sellerDiscountMinor: Number(l.sellerDiscountMinor),
            dealDiscountMinor: Number(l.dealDiscountMinor ?? 0n),
            volumeBps: l.volumeBps ?? 0,
            changedMindReturnable: l.changedMindReturnable ?? true,
            ...campaignLineView(l),
          };
        }),
      };
    }),
    // Payment events are internal (decline codes, retries); the buyer sees the parcel status.
    events: order.events
      .filter((e) => !e.type.startsWith('payment_'))
      .map((e) => ({
        id: e.id,
        subOrderId: e.subOrderId,
        type: e.type,
        payload: buyerPayload(e.type, e.payload),
        actorType: e.actorType,
        createdAt: e.createdAt.toISOString(),
      })),
    spendTiers: extras.spendTiers ?? [],
    deals: extras.deals ?? [],
  };
}
