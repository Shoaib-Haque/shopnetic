import type { SubOrderStatus } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import type { LedgerTx } from '../ledger/ledger.js';
import { syncOrderStatus } from '../operations/parcel.js';
import { earnPointsForParcel } from '../points/points.js';
import { boxOfPart, moveBoxes } from './boxes.js';

/**
 * Shared box pickup without own staff (plan/50 SH-T62, SH-T63): moves a `packed` carrier box to
 * `picked_up` at `eventAt` without triggering a payment capture (part was charged at label time),
 * and writes the `picked_up` order event + `SUBORDER_PICKED_UP` outbox event.
 */
export async function markBoxPickedUpByCarrier(
  tx: LedgerTx,
  params: {
    boxId: string;
    subOrderId: string;
    orderId: string;
    sellerId: string;
    eventAt: Date;
    trackingNo: string | null;
    boxNo: number;
    boxCount: number;
  },
): Promise<{ partStatus: SubOrderStatus }> {
  const { boxId, subOrderId, orderId, sellerId, eventAt, trackingNo, boxNo, boxCount } = params;
  const { partStatus } = await moveBoxes(
    tx,
    { subOrderId, id: boxId, from: ['packed'] },
    'picked_up',
    eventAt,
  );
  const boxMeta = boxOfPart(boxNo, boxCount);
  await tx.orderEvent.create({
    data: {
      orderId,
      subOrderId,
      type: 'picked_up',
      payload: {
        ...boxMeta,
        byCarrier: true,
        ...(trackingNo ? { trackingNo } : {}),
      },
      actorType: 'system',
      actorAccountId: null,
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'sub_order',
      aggregateId: subOrderId,
      eventType: DomainEvent.SUBORDER_PICKED_UP,
      payload: {
        orderId,
        subOrderId,
        sellerId,
        parcelId: boxId,
        byCarrier: true,
        ...boxMeta,
      },
    },
  });
  return { partStatus };
}

/**
 * Shared box delivered transition (plan/50 SH-T63): moves `picked_up` → `delivered`, awards
 * loyalty points once when the seller part finishes (`partStatus === 'delivered'`), and syncs
 * the parent order status. Used by both own-staff delivery (`DeliveryService.deliver`) and the
 * carrier tracking job.
 */
export async function markBoxDelivered(
  tx: LedgerTx,
  params: {
    boxId: string;
    subOrderId: string;
    orderId: string;
    now: Date;
  },
): Promise<{ partStatus: SubOrderStatus }> {
  const { boxId, subOrderId, orderId, now } = params;
  const { partStatus } = await moveBoxes(
    tx,
    { subOrderId, id: boxId, from: ['picked_up'] },
    'delivered',
    now,
  );
  if (partStatus === 'delivered') {
    await earnPointsForParcel(tx, subOrderId, now);
  }
  await syncOrderStatus(tx, orderId);
  return { partStatus };
}
