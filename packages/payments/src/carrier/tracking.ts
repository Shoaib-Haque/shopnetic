import type { ParsedTrackingEvent, ParcelStatus } from '@shopnetic/contracts';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { boxOfPart, moveBoxes } from '../boxes/boxes.js';
import { markBoxDelivered, markBoxPickedUpByCarrier } from '../boxes/box-delivery.js';
import { carrierLossJournal } from '../ledger/journals.js';
import { postJournal, type LedgerTx } from '../ledger/ledger.js';
import { beginBoxRefund } from '../operations/box-refund.js';
import { recordBoxChange, startBoxBack } from '../operations/box-over.js';
import { inTransaction, lockParcel } from '../operations/common.js';
import { syncOrderStatus } from '../operations/parcel.js';
import { runRefund, type RefundCall } from '../operations/refund.js';
import { processReturnLabelEvents } from './return-tracking.js';
import { earnPointsForParcel } from '../points/points.js';
import {
  PaymentError,
  SYSTEM_ACTOR,
  type PaymentActor,
  type PaymentContext,
} from '../operations/types.js';

export type TrackingEventSource = 'webhook' | 'check';

export interface RecordedTrackingEvent {
  id: string;
  eventRef: string;
  labelId: string | null;
  isNew: boolean;
  processedAt: Date | null;
}

const DAILY_CHECK_STALE_HOURS = 48;
const DAILY_CHECK_COOLDOWN_HOURS = 20;
const NO_SCAN_REMIND_HOURS = 72;

/**
 * Stores normalized tracking events idempotently (plan/50 SH-T60, SH-T61). Unknown tracking
 * numbers are stored with `labelId: null` so they can be inspected without breaking ingestion.
 */
export async function recordTrackingEvents(
  prisma: PrismaClient,
  params: {
    provider: string;
    source: TrackingEventSource;
    events: readonly ParsedTrackingEvent[];
  },
): Promise<RecordedTrackingEvent[]> {
  const { provider, source, events } = params;
  if (events.length === 0) return [];

  const trackingNos = [...new Set(events.map((e) => e.trackingNo))];
  const labels = await prisma.shippingLabel.findMany({
    where: { trackingNo: { in: trackingNos } },
    select: { id: true, trackingNo: true, status: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const labelByTracking = new Map<string, string>();
  // Prefer active/bought label over voided if multiple ever shared a tracking number.
  for (const l of labels) {
    if (!l.trackingNo) continue;
    const existing = labelByTracking.get(l.trackingNo);
    if (!existing || l.status === 'bought') {
      labelByTracking.set(l.trackingNo, l.id);
    }
  }

  const out: RecordedTrackingEvent[] = [];
  for (const ev of events) {
    const labelId = labelByTracking.get(ev.trackingNo) ?? null;
    try {
      const created = await prisma.trackingEvent.create({
        data: {
          provider,
          eventRef: ev.eventRef,
          labelId,
          trackingNo: ev.trackingNo,
          status: ev.status,
          substatus: ev.substatus,
          eventAt: new Date(ev.eventAt),
          city: ev.place.city,
          state: ev.place.state,
          country: ev.place.country,
          source,
        },
        select: { id: true, eventRef: true, labelId: true },
      });
      out.push({ ...created, isNew: true, processedAt: null });
    } catch (err: unknown) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await prisma.trackingEvent.findUnique({
          where: { provider_eventRef: { provider, eventRef: ev.eventRef } },
          select: { id: true, eventRef: true, labelId: true, processedAt: true },
        });
        if (existing) {
          out.push({
            id: existing.id,
            eventRef: existing.eventRef,
            labelId: existing.labelId,
            isNew: false,
            processedAt: existing.processedAt,
          });
          continue;
        }
      }
      throw err;
    }
  }
  return out;
}

export interface ProcessTrackingOutcome {
  outcome: 'processed' | 'already_processed' | 'unknown_tracking';
  eventsProcessed: number;
}

async function lockLabelRow(tx: LedgerTx, labelId: string): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT "id" FROM "shipping"."label" WHERE "id" = ${labelId}::uuid FOR UPDATE`,
  );
}

/**
 * Processes a stored tracking event (and any queued unprocessed events for the same label in
 * ascending `eventAt` order) under a label row lock (plan/50 SH-T62). Never moves a box backwards.
 */
export async function processTrackingEvent(
  ctx: PaymentContext,
  trackingEventId: string,
  now: Date = new Date(),
): Promise<ProcessTrackingOutcome> {
  const target = await ctx.prisma.trackingEvent.findUnique({
    where: { id: trackingEventId },
    select: { id: true, labelId: true, trackingNo: true, processedAt: true },
  });
  if (!target) return { outcome: 'already_processed', eventsProcessed: 0 };
  if (target.processedAt !== null) return { outcome: 'already_processed', eventsProcessed: 0 };

  let labelId = target.labelId;
  if (!labelId) {
    const matched = await ctx.prisma.shippingLabel.findFirst({
      where: { trackingNo: target.trackingNo },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    });
    if (matched) {
      labelId = matched.id;
      await ctx.prisma.trackingEvent.updateMany({
        where: { trackingNo: target.trackingNo, labelId: null },
        data: { labelId },
      });
    }
  }

  if (!labelId) {
    await ctx.prisma.trackingEvent.update({
      where: { id: trackingEventId },
      data: { processedAt: now },
    });
    return { outcome: 'unknown_tracking', eventsProcessed: 1 };
  }

  const resolvedLabelId = labelId;
  // plan/50 SH-T79: return and send-back labels move the return, not a box.
  const owner = await ctx.prisma.shippingLabel.findUnique({
    where: { id: resolvedLabelId },
    select: { returnId: true },
  });
  if (owner?.returnId) {
    const n = await processReturnLabelEvents(ctx, resolvedLabelId, owner.returnId, now);
    return { outcome: 'processed', eventsProcessed: n };
  }
  const txResult = await inTransaction(ctx.prisma, async (tx) => {
    await lockLabelRow(tx, resolvedLabelId);
    const pending = await tx.trackingEvent.findMany({
      where: { labelId: resolvedLabelId, processedAt: null },
      orderBy: [{ eventAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
    });
    if (pending.length === 0) {
      return { eventsProcessed: 0, refundCalls: [] as RefundCall[] };
    }

    const label = await tx.shippingLabel.findUnique({
      where: { id: resolvedLabelId },
      select: {
        id: true,
        parcelId: true,
        subOrderId: true,
        sellerId: true,
        status: true,
        trackingNo: true,
        failureCode: true,
        firstScanAt: true,
        lastEventAt: true,
      },
    });
    if (!label) {
      await tx.trackingEvent.updateMany({
        where: { id: { in: pending.map((e) => e.id) } },
        data: { processedAt: now },
      });
      return { eventsProcessed: pending.length, refundCalls: [] as RefundCall[] };
    }

    // Lock the seller part if we have a box so parcel status transitions are serialized.
    if (label.parcelId) {
      await lockParcel(tx, label.subOrderId);
    }

    const refundCalls: RefundCall[] = [];
    let firstScanAt = label.firstScanAt;
    let lastEventAt = label.lastEventAt;
    let trackingStatus: string | undefined;
    let trackingSubstatus: string | null | undefined;
    let nextFailureCode: string | null = label.failureCode;

    for (const ev of pending) {
      // M1: only an event not older than `lastEventAt` may update the label's current tracking status.
      if (lastEventAt === null || ev.eventAt.getTime() >= lastEventAt.getTime()) {
        trackingStatus = ev.status;
        trackingSubstatus = ev.substatus;
        lastEventAt = ev.eventAt;
      }
      const isPhysicalScan =
        ev.status === 'TRANSIT' ||
        ev.status === 'DELIVERED' ||
        ev.status === 'RETURNED' ||
        ev.status === 'FAILURE';
      if (isPhysicalScan && firstScanAt === null) {
        firstScanAt = ev.eventAt;
      }

      if (label.status === 'voided' || label.status === 'void_pending') {
        if (isPhysicalScan) nextFailureCode = 'scan_after_void';
        await tx.trackingEvent.update({ where: { id: ev.id }, data: { processedAt: now } });
        continue;
      }

      const box = label.parcelId
        ? await tx.parcel.findUnique({
            where: { id: label.parcelId },
            select: {
              id: true,
              boxNo: true,
              status: true,
              subOrderId: true,
              subOrder: {
                select: {
                  orderId: true,
                  sellerId: true,
                  _count: { select: { parcels: true } },
                },
              },
            },
          })
        : null;

      if (!box) {
        await tx.trackingEvent.update({ where: { id: ev.id }, data: { processedAt: now } });
        continue;
      }

      const boxCount = box.subOrder._count.parcels;
      const boxMeta = boxOfPart(box.boxNo, boxCount);

      if (box.status === 'cancelled' || box.status === 'returned') {
        if (isPhysicalScan) nextFailureCode = 'scan_after_close';
        await tx.trackingEvent.update({ where: { id: ev.id }, data: { processedAt: now } });
        continue;
      }

      if (ev.status === 'TRANSIT') {
        if (nextFailureCode === 'carrier_problem') nextFailureCode = null;
        if (box.status === 'packed') {
          await markBoxPickedUpByCarrier(tx, {
            boxId: box.id,
            subOrderId: box.subOrderId,
            orderId: box.subOrder.orderId,
            sellerId: box.subOrder.sellerId,
            eventAt: ev.eventAt,
            trackingNo: label.trackingNo,
            boxNo: box.boxNo,
            boxCount,
          });
        }
      } else if (ev.status === 'DELIVERED') {
        if (box.status === 'packed') {
          await markBoxPickedUpByCarrier(tx, {
            boxId: box.id,
            subOrderId: box.subOrderId,
            orderId: box.subOrder.orderId,
            sellerId: box.subOrder.sellerId,
            eventAt: ev.eventAt,
            trackingNo: label.trackingNo,
            boxNo: box.boxNo,
            boxCount,
          });
        }
        if (box.status === 'packed' || box.status === 'picked_up') {
          if (nextFailureCode === 'carrier_problem') nextFailureCode = null;
          await markBoxDelivered(tx, {
            boxId: box.id,
            subOrderId: box.subOrderId,
            orderId: box.subOrder.orderId,
            now: ev.eventAt,
          });
          await tx.orderEvent.create({
            data: {
              orderId: box.subOrder.orderId,
              subOrderId: box.subOrderId,
              type: 'delivered',
              payload: { ...boxMeta, byCarrier: true },
              actorType: 'system',
              actorAccountId: null,
            },
          });
          await tx.orderOutbox.create({
            data: {
              aggregateType: 'sub_order',
              aggregateId: box.subOrderId,
              eventType: DomainEvent.SUBORDER_DELIVERED,
              payload: {
                orderId: box.subOrder.orderId,
                subOrderId: box.subOrderId,
                sellerId: box.subOrder.sellerId,
                parcelId: box.id,
                byCarrier: true,
                ...boxMeta,
              },
            },
          });
        }
      } else if (ev.status === 'RETURNED') {
        if (box.status === 'packed') {
          await markBoxPickedUpByCarrier(tx, {
            boxId: box.id,
            subOrderId: box.subOrderId,
            orderId: box.subOrder.orderId,
            sellerId: box.subOrder.sellerId,
            eventAt: ev.eventAt,
            trackingNo: label.trackingNo,
            boxNo: box.boxNo,
            boxCount,
          });
        }
        if (box.status === 'packed' || box.status === 'picked_up') {
          const { call } = await startBoxBack(
            tx,
            { id: box.id, subOrderId: box.subOrderId, boxCount },
            false,
          );
          if (call) refundCalls.push(call);
          await tx.orderEvent.create({
            data: {
              orderId: box.subOrder.orderId,
              subOrderId: box.subOrderId,
              type: 'returning',
              payload: { ...boxMeta, byCarrier: true },
              actorType: 'system',
              actorAccountId: null,
            },
          });
          await tx.orderOutbox.create({
            data: {
              aggregateType: 'sub_order',
              aggregateId: box.subOrderId,
              eventType: DomainEvent.SUBORDER_RETURNING,
              payload: {
                orderId: box.subOrder.orderId,
                subOrderId: box.subOrderId,
                sellerId: box.subOrder.sellerId,
                parcelId: box.id,
                byCarrier: true,
                ...boxMeta,
              },
            },
          });
        }
      } else if (ev.status === 'FAILURE') {
        // L3: a FAILURE after the box is already delivered must not flag the label.
        if (box.status !== 'delivered') {
          nextFailureCode = 'carrier_problem';
          await tx.orderOutbox.create({
            data: {
              aggregateType: 'sub_order',
              aggregateId: box.subOrderId,
              eventType: DomainEvent.SUBORDER_CARRIER_PROBLEM,
              payload: {
                orderId: box.subOrder.orderId,
                subOrderId: box.subOrderId,
                sellerId: box.subOrder.sellerId,
                parcelId: box.id,
                labelId: label.id,
                ...(label.trackingNo ? { trackingNo: label.trackingNo } : {}),
                ...boxMeta,
              },
            },
          });
        }
      }

      await tx.trackingEvent.update({ where: { id: ev.id }, data: { processedAt: now } });
    }

    // SH5b: every worked scan re-reads open order pages, also when the box status did not change
    // (a second TRANSIT, PRE_TRANSIT, FAILURE). Ids only; the page reads the scans itself.
    if (label.parcelId) {
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: label.subOrderId,
          eventType: DomainEvent.SUBORDER_TRACKING_UPDATED,
          payload: { subOrderId: label.subOrderId, parcelId: label.parcelId },
        },
      });
    }

    await tx.shippingLabel.update({
      where: { id: resolvedLabelId },
      data: {
        ...(trackingStatus !== undefined
          ? { trackingStatus, trackingSubstatus: trackingSubstatus ?? null }
          : {}),
        firstScanAt,
        lastEventAt,
        failureCode: nextFailureCode,
      },
    });

    return { eventsProcessed: pending.length, refundCalls };
  });

  for (const call of txResult.refundCalls) {
    try {
      await runRefund(ctx, call, SYSTEM_ACTOR);
    } catch (err: unknown) {
      ctx.logger.warn(
        { refundId: call.refundId, err: err instanceof Error ? err.message : String(err) },
        'carrier returned box refund attempt deferred to settle sweeper',
      );
    }
  }

  return { outcome: 'processed', eventsProcessed: txResult.eventsProcessed };
}

/**
 * Admin "Lost by carrier" (plan/50 SH-D7, SH-T66):
 * Cancels a carrier box that has a bought label and is not delivered, issues an SH3 box refund to
 * the buyer (with credit note), and posts `carrier_loss` (Dr `carrier_loss_expense` / Cr
 * `escrow(sellerId)`) so the seller ends as if the box had been delivered. Label cost stays.
 */
export async function markLostByCarrier(
  ctx: PaymentContext,
  params: {
    boxId: string;
    note: string;
    expectedUpdatedAt: string;
    actor: PaymentActor & { accountId: string; ip?: string; correlationId?: string };
    now?: Date;
  },
): Promise<{ boxId: string; sellerCompensationMinor: bigint }> {
  const now = params.now ?? new Date();
  const { call, sellerCompensationMinor } = await inTransaction(ctx.prisma, async (tx) => {
    const box = await tx.parcel.findUnique({
      where: { id: params.boxId },
      select: {
        id: true,
        boxNo: true,
        way: true,
        status: true,
        updatedAt: true,
        subOrderId: true,
        subOrder: {
          select: {
            id: true,
            orderId: true,
            sellerId: true,
            _count: { select: { parcels: true } },
          },
        },
      },
    });
    if (!box) throw new PaymentError('NOT_FOUND', 'Box not found');

    await lockParcel(tx, box.subOrderId);

    const freshBox = await tx.parcel.findUniqueOrThrow({
      where: { id: box.id },
      select: { id: true, status: true, updatedAt: true, way: true },
    });
    if (freshBox.updatedAt.toISOString() !== params.expectedUpdatedAt) {
      throw new PaymentError('CONFLICT', 'Box was changed by someone else');
    }
    if (freshBox.way !== 'carrier') {
      throw new PaymentError('INVALID_STATE', 'Only carrier boxes can be marked lost by carrier');
    }
    const allowedFrom: readonly ParcelStatus[] = ['waiting', 'packed', 'picked_up'];
    if (!allowedFrom.includes(freshBox.status)) {
      throw new PaymentError('INVALID_STATE', `Box is already ${freshBox.status}`);
    }

    const boughtLabel = await tx.shippingLabel.findFirst({
      where: { parcelId: box.id, status: 'bought' },
      select: { id: true, failureCode: true },
    });
    if (!boughtLabel) {
      throw new PaymentError('INVALID_STATE', 'Box has no bought carrier label');
    }
    if (boughtLabel.failureCode === 'carrier_problem') {
      await tx.shippingLabel.update({
        where: { id: boughtLabel.id },
        data: { failureCode: null },
      });
    }

    // SH3 box refund (or whole part if last live box). Never void the bought label (SH-T66).
    const refundCall = await beginBoxRefund(tx, box.subOrderId, box.id);
    const refundRow = await tx.paymentRefund.findFirst({
      where: { subOrderId: box.subOrderId, parcelId: box.id },
      orderBy: { createdAt: 'desc' },
      select: {
        itemsMinor: true,
        platformDiscountMinor: true,
        commissionBackMinor: true,
      },
    });

    const sellerTaken = refundRow
      ? refundRow.itemsMinor + refundRow.platformDiscountMinor - refundRow.commissionBackMinor
      : 0n;

    const { partStatus } = await moveBoxes(
      tx,
      { subOrderId: box.subOrderId, id: box.id, from: ['waiting', 'packed', 'picked_up'] },
      'cancelled',
      now,
    );
    await tx.parcel.update({
      where: { id: box.id },
      data: { cancelledBy: 'staff', cancelReason: 'carrier_lost' },
    });
    if (partStatus === 'delivered') {
      await earnPointsForParcel(tx, box.subOrderId, now);
    }
    await syncOrderStatus(tx, box.subOrder.orderId);

    await recordBoxChange(tx, {
      sub: {
        id: box.subOrderId,
        orderId: box.subOrder.orderId,
        sellerId: box.subOrder.sellerId,
      },
      boxId: box.id,
      actor: {
        type: 'staff',
        accountId: params.actor.accountId,
        ip: params.actor.ip,
        correlationId: params.actor.correlationId,
      },
      type: 'cancelled',
      eventName: DomainEvent.SUBORDER_BOX_CANCELLED,
      payload: {
        reason: 'carrier_lost',
        ...boxOfPart(box.boxNo, box.subOrder._count.parcels),
      },
      staffOnly: { note: params.note },
      before: { status: freshBox.status },
      after: { status: 'cancelled', cancelReason: 'carrier_lost', partStatus },
    });

    if (sellerTaken > 0n) {
      await postJournal(
        tx,
        carrierLossJournal(
          box.id,
          box.subOrder.sellerId,
          sellerTaken,
          `box:${box.boxNo} ${params.note}`.slice(0, 200),
        ),
      );
    }

    return { call: refundCall, sellerCompensationMinor: sellerTaken };
  });

  if (call) {
    await runRefund(ctx, call, params.actor);
  }
  return { boxId: params.boxId, sellerCompensationMinor };
}

/**
 * Labels eligible for daily tracking check (plan/50 SH-T64): carrier boxes `packed` or
 * `picked_up`, bought label, last event (or boughtAt) older than 48h, not checked in last 20h.
 */
export async function findDailyTrackingCheckLabels(
  prisma: PrismaClient,
  now: Date = new Date(),
  limit: number = 500,
): Promise<{ id: string; provider: string; carrier: string; trackingNo: string }[]> {
  const staleCutoff = new Date(now.getTime() - DAILY_CHECK_STALE_HOURS * 3_600_000);
  const checkedCutoff = new Date(now.getTime() - DAILY_CHECK_COOLDOWN_HOURS * 3_600_000);
  return prisma.$queryRaw<{ id: string; provider: string; carrier: string; trackingNo: string }[]>(
    Prisma.sql`
      SELECT l."id", l."provider", l."carrier", l."tracking_no" AS "trackingNo"
      FROM "shipping"."label" l
      LEFT JOIN "orders"."parcel" p ON p."id" = l."parcel_id"
      LEFT JOIN "orders"."return_request" r ON r."id" = l."return_id"
      WHERE l."status" = 'bought'
        AND l."tracking_no" IS NOT NULL
        AND (
          (p."way" = 'carrier' AND p."status" IN ('packed', 'picked_up'))
          -- SH-T79: open return and send-back labels too.
          OR (r."way" = 'carrier' AND l."kind" = 'return' AND r."status" IN ('approved', 'in_transit'))
          OR (r."way" = 'carrier' AND l."kind" = 'send_back' AND r."status" = 'sending_back')
        )
        AND COALESCE(l."last_event_at", l."bought_at", l."created_at") <= ${staleCutoff}
        AND (l."checked_at" IS NULL OR l."checked_at" <= ${checkedCutoff})
      ORDER BY l."checked_at" ASC NULLS FIRST, l."id" ASC
      LIMIT ${limit}
    `,
  );
}

/**
 * Sends one `SUBORDER_CARRIER_NO_SCAN` reminder event when a bought label's box is still `packed`
 * 3 days (72 hours) after purchase with no physical scan (plan/50 SH-T65).
 */
export async function remindNoScanLabels(
  prisma: PrismaClient,
  now: Date = new Date(),
  limit: number = 200,
): Promise<number> {
  const cutoff = new Date(now.getTime() - NO_SCAN_REMIND_HOURS * 3_600_000);
  const rows = await prisma.$queryRaw<
    {
      id: string;
      parcelId: string;
      subOrderId: string;
      orderId: string;
      sellerId: string;
      trackingNo: string | null;
      boxNo: number;
      boxCount: number;
    }[]
  >(Prisma.sql`
    SELECT l."id", l."parcel_id" AS "parcelId", l."sub_order_id" AS "subOrderId",
           so."order_id" AS "orderId", l."seller_id" AS "sellerId",
           l."tracking_no" AS "trackingNo", p."box_no" AS "boxNo",
           (SELECT count(*)::int FROM "orders"."parcel" p2 WHERE p2."sub_order_id" = so."id") AS "boxCount"
    FROM "shipping"."label" l
    JOIN "orders"."parcel" p ON p."id" = l."parcel_id"
    JOIN "orders"."sub_order" so ON so."id" = l."sub_order_id"
    WHERE l."status" = 'bought'
      AND l."first_scan_at" IS NULL
      AND l."no_scan_reminded_at" IS NULL
      AND l."bought_at" <= ${cutoff}
      AND p."way" = 'carrier'
      AND p."status" = 'packed'
    ORDER BY l."bought_at" ASC, l."id" ASC
    LIMIT ${limit}
  `);

  let sent = 0;
  for (const row of rows) {
    const claimed = await inTransaction(prisma, async (tx) => {
      const updated = await tx.shippingLabel.updateMany({
        where: { id: row.id, noScanRemindedAt: null },
        data: { noScanRemindedAt: now },
      });
      if (updated.count === 0) return false;
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'sub_order',
          aggregateId: row.subOrderId,
          eventType: DomainEvent.SUBORDER_CARRIER_NO_SCAN,
          payload: {
            orderId: row.orderId,
            subOrderId: row.subOrderId,
            sellerId: row.sellerId,
            parcelId: row.parcelId,
            labelId: row.id,
            ...(row.trackingNo ? { trackingNo: row.trackingNo } : {}),
            ...boxOfPart(row.boxNo, row.boxCount),
          },
        },
      });
      return true;
    });
    if (claimed) sent += 1;
  }
  return sent;
}

const CHECKABLE_FAILURE_CODES = new Set(['carrier_problem', 'scan_after_void', 'scan_after_close']);

/**
 * Admin "Mark as checked" (plan/50 SH5a-fix L1): clears `carrier_problem`, `scan_after_void`, or
 * `scan_after_close` from "Needs attention", with an audited note.
 */
export async function markLabelChecked(
  ctx: PaymentContext,
  params: {
    labelId: string;
    note: string;
    actor: PaymentActor & { accountId: string; ip?: string; correlationId?: string };
  },
): Promise<{ labelId: string; clearedReason: string }> {
  return inTransaction(ctx.prisma, async (tx) => {
    await lockLabelRow(tx, params.labelId);
    const label = await tx.shippingLabel.findUnique({
      where: { id: params.labelId },
      select: { id: true, failureCode: true },
    });
    if (!label) throw new PaymentError('NOT_FOUND', 'Label not found');
    if (!label.failureCode || !CHECKABLE_FAILURE_CODES.has(label.failureCode)) {
      throw new PaymentError('INVALID_STATE', 'Label has no checkable carrier attention reason');
    }
    const clearedReason = label.failureCode;
    await tx.shippingLabel.update({
      where: { id: label.id },
      data: { failureCode: null },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: params.actor.accountId,
        action: 'shipping.label_checked',
        targetType: 'shipping_label',
        targetId: label.id,
        before: { failureCode: clearedReason },
        after: { failureCode: null, note: params.note },
        ip: params.actor.ip ?? null,
        correlationId: params.actor.correlationId ?? null,
      },
    });
    return { labelId: label.id, clearedReason };
  });
}

/**
 * Events received more than 10 minutes ago that are still unprocessed (plan/50 SH5a-fix M2).
 */
export async function findStaleUnprocessedTrackingEvents(
  prisma: PrismaClient,
  now: Date = new Date(),
  limit: number = 500,
): Promise<{ id: string; eventRef: string; labelId: string | null }[]> {
  const cutoff = new Date(now.getTime() - 10 * 60_000);
  return prisma.trackingEvent.findMany({
    where: {
      processedAt: null,
      receivedAt: { lte: cutoff },
    },
    select: { id: true, eventRef: true, labelId: true },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
}
