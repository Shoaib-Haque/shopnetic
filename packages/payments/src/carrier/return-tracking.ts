import { DomainEvent } from '@shopnetic/events';
import { carrierLabelJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { inTransaction } from '../operations/common.js';
import type { PaymentContext } from '../operations/types.js';
import { lockReturnLabels } from './labels.js';

/** The seller has this long to inspect a return that arrived (plan/47 RT-D5). */
const INSPECT_MS = 2 * 86_400_000;

const PHYSICAL = new Set(['TRANSIT', 'DELIVERED', 'RETURNED', 'FAILURE']);

interface ReturnRow {
  id: string;
  orderId: string;
  subOrderId: string;
  returnNumber: string;
}

function ids(ret: ReturnRow) {
  return {
    orderId: ret.orderId,
    subOrderId: ret.subOrderId,
    returnId: ret.id,
    returnNumber: ret.returnNumber,
  };
}

/** First scan of a return label: the buyer dropped the box off (same as a driver's collect). */
async function returnPickedUp(tx: LedgerTx, ret: ReturnRow, at: Date): Promise<void> {
  await tx.returnRequest.update({
    where: { id: ret.id },
    data: { status: 'in_transit', pickedUpAt: at, returnCodeHash: null },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.picked_up',
      payload: { byCarrier: true },
      actorType: 'system',
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: ret.id,
      eventType: DomainEvent.RETURN_PICKED_UP,
      payload: { ...ids(ret), byCarrier: true },
    },
  });
}

/** Delivered to the seller: the inspection clock starts (plan/47 RT-D5, plan/50 SH-T79). */
async function returnArrived(tx: LedgerTx, ret: ReturnRow, now: Date): Promise<void> {
  const deadline = new Date(now.getTime() + INSPECT_MS);
  await tx.returnRequest.update({
    where: { id: ret.id },
    data: { status: 'received', receivedAt: now, sellerDeadlineAt: deadline },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.received',
      payload: { sellerDeadlineAt: deadline.toISOString(), byCarrier: true },
      actorType: 'system',
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: ret.id,
      eventType: DomainEvent.RETURN_RECEIVED,
      payload: { ...ids(ret), sellerDeadlineAt: deadline.toISOString(), byCarrier: true },
    },
  });
}

/** First scan of a send-back label: the rejected items left the seller (plan/47 RT-D12). */
async function sendBackLeft(tx: LedgerTx, ret: ReturnRow, at: Date): Promise<void> {
  await tx.returnRequest.update({ where: { id: ret.id }, data: { sendBackPickedUpAt: at } });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.send_back_picked_up',
      payload: { byCarrier: true },
      actorType: 'system',
    },
  });
}

/** The rejected items are back with the buyer: the return is closed (same as the driver's). */
async function sentBack(tx: LedgerTx, ret: ReturnRow, now: Date): Promise<void> {
  await tx.returnRequest.update({
    where: { id: ret.id },
    data: { status: 'closed', closedAt: now, returnCodeHash: null },
  });
  await tx.returnLine.updateMany({
    where: { returnId: ret.id, isOpen: true, inspection: 'rejected' },
    data: { isOpen: false },
  });
  await tx.returnEvent.create({
    data: {
      returnId: ret.id,
      type: 'return.sent_back',
      payload: { byCarrier: true },
      actorType: 'system',
    },
  });
  await tx.orderOutbox.create({
    data: {
      aggregateType: 'return_request',
      aggregateId: ret.id,
      eventType: DomainEvent.RETURN_SENT_BACK,
      payload: { ...ids(ret), byCarrier: true },
    },
  });
}

/**
 * Works the stored scans of a return or send-back label (plan/50 SH-T79), oldest first, under the
 * return lock. A return label: first scan → `in_transit`, `DELIVERED` → `received`; a send-back
 * label: first scan → items left the seller, `DELIVERED` → `closed`. `RETURNED` and `FAILURE` only
 * flag the label (`carrier_problem`). A return never goes backwards; a scan on a cancelled return,
 * or one that went to own staff, flags `scan_after_close`. A return label is booked at its first
 * scan, whatever the return's state, because the carrier charges it then (SH-T76).
 */
export async function processReturnLabelEvents(
  ctx: PaymentContext,
  labelId: string,
  returnId: string,
  now: Date,
): Promise<number> {
  return inTransaction(ctx.prisma, async (tx) => {
    await lockReturnLabels(tx, returnId);
    const pending = await tx.trackingEvent.findMany({
      where: { labelId, processedAt: null },
      orderBy: [{ eventAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
    });
    if (pending.length === 0) return 0;
    const label = await tx.shippingLabel.findUniqueOrThrow({ where: { id: labelId } });
    const ret = await tx.returnRequest.findUniqueOrThrow({
      where: { id: returnId },
      select: {
        id: true,
        orderId: true,
        subOrderId: true,
        returnNumber: true,
        status: true,
        way: true,
        sendBackPickedUpAt: true,
      },
    });
    let status = ret.status;
    let sendBackPickedUp = ret.sendBackPickedUpAt !== null;
    let firstScanAt = label.firstScanAt;
    let lastEventAt = label.lastEventAt;
    let trackingStatus: string | undefined;
    let trackingSubstatus: string | null | undefined;
    let failureCode = label.failureCode;
    const isReturn = label.kind === 'return';

    for (const ev of pending) {
      if (lastEventAt === null || ev.eventAt.getTime() >= lastEventAt.getTime()) {
        trackingStatus = ev.status;
        trackingSubstatus = ev.substatus;
        lastEventAt = ev.eventAt;
      }
      const physical = PHYSICAL.has(ev.status);
      if (physical && firstScanAt === null) firstScanAt = ev.eventAt;
      const moves = ev.status === 'TRANSIT' || ev.status === 'DELIVERED';
      const problem = ev.status === 'RETURNED' || ev.status === 'FAILURE';

      if (label.status === 'voided' || label.status === 'void_pending') {
        if (physical) failureCode = 'scan_after_void';
      } else if (ret.way !== 'carrier' || status === 'cancelled') {
        if (physical) failureCode = 'scan_after_close';
      } else if (isReturn) {
        if (moves && status === 'approved') {
          await returnPickedUp(tx, ret, ev.eventAt);
          status = 'in_transit';
          if (failureCode === 'carrier_problem') failureCode = null;
        }
        if (ev.status === 'DELIVERED' && status === 'in_transit') {
          await returnArrived(tx, ret, now);
          status = 'received';
          if (failureCode === 'carrier_problem') failureCode = null;
        }
        if (problem && (status === 'approved' || status === 'in_transit')) {
          failureCode = 'carrier_problem';
        }
      } else if (status === 'sending_back') {
        if (moves && !sendBackPickedUp) {
          await sendBackLeft(tx, ret, ev.eventAt);
          sendBackPickedUp = true;
          if (failureCode === 'carrier_problem') failureCode = null;
        }
        if (ev.status === 'DELIVERED') {
          await sentBack(tx, ret, now);
          status = 'closed';
          if (failureCode === 'carrier_problem') failureCode = null;
        }
        if (problem) failureCode = 'carrier_problem';
      }
      await tx.trackingEvent.update({ where: { id: ev.id }, data: { processedAt: now } });
    }

    // SH-T76: a return label costs nothing until it is used.
    if (isReturn && label.firstScanAt === null && firstScanAt !== null && label.costMinor > 0n) {
      await postJournal(tx, carrierLabelJournal(label.id, label.costMinor));
    }
    await tx.orderOutbox.create({
      data: {
        aggregateType: 'return_request',
        aggregateId: returnId,
        eventType: DomainEvent.RETURN_TRACKING_UPDATED,
        payload: { returnId, labelId },
      },
    });
    await tx.shippingLabel.update({
      where: { id: labelId },
      data: {
        ...(trackingStatus !== undefined
          ? { trackingStatus, trackingSubstatus: trackingSubstatus ?? null }
          : {}),
        firstScanAt,
        lastEventAt,
        failureCode,
      },
    });
    return pending.length;
  });
}
