import {
  type AddressView,
  type CancelReason,
  type OrderDetailView,
  type OrderStatus,
  type SubOrderStatus,
  type ActorType,
  type PaymentMethodType,
} from '@shopnetic/contracts';
import { isRecord } from '../common/is-record.js';
import { lineTitle } from './line-title.js';

export interface OrderDetailSource {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentMethodType: PaymentMethodType;
  currency: string;
  itemsSubtotalMinor: bigint;
  shippingTotalMinor: bigint;
  taxTotalMinor: bigint;
  grandTotalMinor: bigint;
  shippingAddress: unknown;
  placedAt: Date;
  subOrders: {
    id: string;
    sellerId: string;
    sellerNameSnapshot: string;
    status: SubOrderStatus;
    itemsSubtotalMinor: bigint;
    shippingMinor: bigint;
    taxMinor: bigint;
    totalMinor: bigint;
    handlingDays: number;
    shipBy: Date | null;
    confirmedAt: Date | null;
    packedAt: Date | null;
    pickedUpAt: Date | null;
    deliveredAt: Date | null;
    cancelledAt: Date | null;
    cancelReason: CancelReason | null;
    lines: {
      id: string;
      offerId: string;
      variantId: string;
      productId: string;
      titleSnapshot: unknown;
      mediaKey: string | null;
      qty: number;
      unitPriceMinor: bigint;
      lineTotalMinor: bigint;
      taxMinor: bigint;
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

/** `codes`: delivery codes per sub-order id, only for the buyer's own order page. */
export function toOrderDetailView(
  order: OrderDetailSource,
  codes: ReadonlyMap<string, string> = new Map(),
): OrderDetailView {
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethodType: order.paymentMethodType,
    currency: 'USD',
    itemsSubtotalMinor: Number(order.itemsSubtotalMinor),
    shippingTotalMinor: Number(order.shippingTotalMinor),
    taxTotalMinor: Number(order.taxTotalMinor),
    grandTotalMinor: Number(order.grandTotalMinor),
    shippingAddress: order.shippingAddress as AddressView,
    placedAt: order.placedAt.toISOString(),
    subOrders: order.subOrders.map((s) => ({
      id: s.id,
      sellerId: s.sellerId,
      sellerName: s.sellerNameSnapshot,
      status: s.status,
      itemsSubtotalMinor: Number(s.itemsSubtotalMinor),
      shippingMinor: Number(s.shippingMinor),
      taxMinor: Number(s.taxMinor),
      totalMinor: Number(s.totalMinor),
      handlingDays: s.handlingDays,
      shipBy: s.shipBy ? s.shipBy.toISOString() : null,
      confirmedAt: s.confirmedAt ? s.confirmedAt.toISOString() : null,
      packedAt: s.packedAt ? s.packedAt.toISOString() : null,
      pickedUpAt: s.pickedUpAt ? s.pickedUpAt.toISOString() : null,
      deliveredAt: s.deliveredAt ? s.deliveredAt.toISOString() : null,
      cancelledAt: s.cancelledAt ? s.cancelledAt.toISOString() : null,
      cancelReason: s.cancelReason,
      deliveryCode: codes.get(s.id) ?? null,
      lines: s.lines.map((l) => {
        return {
          id: l.id,
          offerId: l.offerId,
          variantId: l.variantId,
          productId: l.productId,
          title: lineTitle(l.titleSnapshot),
          mediaKey: l.mediaKey,
          qty: l.qty,
          unitPriceMinor: Number(l.unitPriceMinor),
          lineTotalMinor: Number(l.lineTotalMinor),
          taxMinor: Number(l.taxMinor),
        };
      }),
    })),
    // Payment events are internal (decline codes, retries); the buyer sees the parcel status.
    events: order.events
      .filter((e) => !e.type.startsWith('payment_'))
      .map((e) => ({
        id: e.id,
        subOrderId: e.subOrderId,
        type: e.type,
        payload: isRecord(e.payload) ? e.payload : {},
        actorType: e.actorType,
        createdAt: e.createdAt.toISOString(),
      })),
  };
}
