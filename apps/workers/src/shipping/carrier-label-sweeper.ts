import type { PrismaClient } from '@shopnetic/db';
import { LABEL_FILE_KEEP_DAYS } from '@shopnetic/contracts';
import type { CarrierTrackingJob } from '@shopnetic/events';
import {
  buyStoredLabel,
  checkLabelVoid,
  copyLabelFile,
  ensureReturnLabel,
  findDailyTrackingCheckLabels,
  findReturnsWantingLabel,
  findStaleUnprocessedTrackingEvents,
  lookUpBuyingLabel,
  recordTrackingEvents,
  remindNoScanLabels,
  sendLabelVoid,
  type LabelContext,
} from '@shopnetic/payments';

export const CARRIER_LABEL_QUEUE_NAME = 'carrier-label-sweep';
export const CARRIER_LABEL_SCHEDULER_ID = 'carrier-label-every-minute';
export const CARRIER_LABEL_DAILY_QUEUE_NAME = 'carrier-label-daily';
export const CARRIER_LABEL_DAILY_SCHEDULER_ID = 'carrier-label-daily';

const BATCH = 50;

export interface CarrierLabelSweepResult {
  bought: number;
  lookedUp: number;
  copied: number;
  voidsSent: number;
  /** New return labels of carrier returns (plan/50 SH-T75). */
  returnLabels: number;
  /** Labels left alone because `CARRIER_PROVIDER=none` (SH-T32). */
  waitingForCarrier: number;
}

/**
 * Every minute (plan/50 SH-T40, SH-T41, SH-T44, SH-T49): buys the labels whose card charge has
 * finished, looks for labels bought without an answer, copies label files and sends voids. Each
 * step claims its label under the lock (`next_try_at`), so two runs never ask twice. A failure of
 * one label is logged and the others go on.
 */
export async function sweepCarrierLabels(ctx: LabelContext): Promise<CarrierLabelSweepResult> {
  const result: CarrierLabelSweepResult = {
    bought: 0,
    lookedUp: 0,
    copied: 0,
    voidsSent: 0,
    returnLabels: 0,
    waitingForCarrier: 0,
  };
  const { prisma } = ctx;
  const due = { OR: [{ nextTryAt: null }, { nextTryAt: { lte: new Date() } }] };
  if (!ctx.carrier) {
    result.waitingForCarrier = await prisma.shippingLabel.count({
      where: { status: { in: ['pending', 'buying', 'void_pending'] } },
    });
    if (result.waitingForCarrier > 0) {
      ctx.logger.warn({ ...result }, 'carrier labels wait: CARRIER_PROVIDER is none');
    }
    return result;
  }
  const ids = async (where: Parameters<PrismaClient['shippingLabel']['findMany']>[0]) =>
    (
      await prisma.shippingLabel.findMany({
        ...where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      })
    ).map((r) => r.id);

  const each = async (list: string[], step: string, run: (id: string) => Promise<boolean>) => {
    let n = 0;
    for (const labelId of list) {
      try {
        if (await run(labelId)) n += 1;
      } catch (err: unknown) {
        ctx.logger.warn(
          { labelId, step, err: err instanceof Error ? err.message : String(err) },
          'carrier label step failed',
        );
      }
    }
    return n;
  };

  result.bought = await each(
    await ids({ where: { status: 'pending', ...due } }),
    'buy',
    async (id) => (await buyStoredLabel(ctx, id)).status === 'bought',
  );
  // SH-T75: carrier returns still without a label (the API's first try failed or was not made).
  for (const returnId of await findReturnsWantingLabel(prisma, new Date())) {
    try {
      if ((await ensureReturnLabel(ctx, returnId))?.status === 'bought') result.returnLabels += 1;
    } catch (err: unknown) {
      ctx.logger.warn(
        { returnId, step: 'return_label', err: err instanceof Error ? err.message : String(err) },
        'carrier label step failed',
      );
    }
  }
  result.lookedUp = await each(
    await ids({ where: { status: 'buying', ...due } }),
    'look_up',
    async (id) => (await lookUpBuyingLabel(ctx, id)).status !== 'buying',
  );
  result.copied = await each(
    await ids({ where: { status: 'bought', fileKey: null, providerFileUrl: { not: null } } }),
    'copy_file',
    (id) => copyLabelFile(ctx, id),
  );
  result.voidsSent = await each(
    await ids({ where: { status: 'void_pending', voidRef: null, ...due } }),
    'send_void',
    async (id) => (await sendLabelVoid(ctx, id)).status !== 'void_pending',
  );
  if (Object.values(result).some((n: number) => n > 0)) {
    ctx.logger.info({ ...result }, 'carrier label sweep finished a run');
  }
  return result;
}

export interface CarrierLabelDailyResult {
  voidsChecked: number;
  filesDeleted: number;
  trackingChecked: number;
  trackingEventsQueued: number;
  trackingRequeued: number;
  noScanReminded: number;
}

/**
 * Daily (plan/50 SH-T44, SH-T49, SH-T64, SH-T65): asks for voids that were accepted but not
 * finished, deletes our copy of a label file 30 days after delivery or void, checks tracking for
 * quiet carrier boxes (up to 500), and sends the 3-day no-scan reminder.
 */
export async function sweepCarrierLabelsDaily(
  ctx: LabelContext,
  now: Date = new Date(),
  enqueueTracking?: (job: CarrierTrackingJob) => Promise<unknown>,
): Promise<CarrierLabelDailyResult> {
  const result: CarrierLabelDailyResult = {
    voidsChecked: 0,
    filesDeleted: 0,
    trackingChecked: 0,
    trackingEventsQueued: 0,
    trackingRequeued: 0,
    noScanReminded: 0,
  };
  const { prisma } = ctx;
  if (ctx.carrier) {
    const open = await prisma.shippingLabel.findMany({
      where: { status: 'void_pending', voidRef: { not: null } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: 500,
    });
    for (const { id } of open) {
      try {
        if ((await checkLabelVoid(ctx, id)).status !== 'void_pending') result.voidsChecked += 1;
      } catch (err: unknown) {
        ctx.logger.warn(
          { labelId: id, err: err instanceof Error ? err.message : String(err) },
          'label void check failed',
        );
      }
    }
  }
  const cutoff = new Date(now.getTime() - LABEL_FILE_KEEP_DAYS * 86_400_000);
  const old = await prisma.$queryRaw<{ id: string; file_key: string }[]>`
    SELECT l.id, l.file_key
    FROM shipping.label l
    LEFT JOIN orders.parcel p ON p.id = l.parcel_id
    LEFT JOIN orders.return_request r ON r.id = l.return_id
    WHERE l.file_key IS NOT NULL
      AND l.file_deleted_at IS NULL
      AND (
        l.voided_at <= ${cutoff} OR p.delivered_at <= ${cutoff}
        -- plan/50 SH-T78: a return label after the return arrived or was cancelled, a send-back
        -- label after the return was closed or cancelled.
        OR (l.kind = 'return' AND COALESCE(r.received_at, r.cancelled_at) <= ${cutoff})
        OR (l.kind = 'send_back' AND COALESCE(r.closed_at, r.cancelled_at) <= ${cutoff})
      )
    ORDER BY l.id ASC
    LIMIT 500
  `;
  for (const label of old) {
    try {
      await ctx.files.remove(label.file_key);
      await prisma.shippingLabel.update({
        where: { id: label.id },
        data: { fileDeletedAt: now },
      });
      result.filesDeleted += 1;
    } catch (err: unknown) {
      ctx.logger.warn(
        { labelId: label.id, err: err instanceof Error ? err.message : String(err) },
        'label file delete failed',
      );
    }
  }
  if (ctx.carrier) {
    const stale = await findDailyTrackingCheckLabels(prisma, now, 500);
    for (const label of stale) {
      try {
        const res = await ctx.carrier.getTracking(label.carrier, label.trackingNo);
        if (res.status === 'unknown') continue;
        result.trackingChecked += 1;
        await prisma.shippingLabel.update({
          where: { id: label.id },
          data: { checkedAt: now },
        });
        if (res.status === 'ok' && res.value.length > 0) {
          const recorded = await recordTrackingEvents(prisma, {
            provider: ctx.carrier.name,
            source: 'check',
            events: res.value,
          });
          for (const rec of recorded) {
            if (!rec.isNew || !enqueueTracking) continue;
            await enqueueTracking({
              trackingEventId: rec.id,
              eventRef: rec.eventRef,
              labelId: rec.labelId,
            });
            result.trackingEventsQueued += 1;
          }
        }
      } catch (err: unknown) {
        ctx.logger.warn(
          { labelId: label.id, err: err instanceof Error ? err.message : String(err) },
          'daily tracking check failed',
        );
      }
    }
  }
  if (enqueueTracking) {
    const staleEvents = await findStaleUnprocessedTrackingEvents(prisma, now, 500);
    for (const ev of staleEvents) {
      try {
        await enqueueTracking({
          trackingEventId: ev.id,
          eventRef: ev.eventRef,
          labelId: ev.labelId,
        });
        result.trackingRequeued += 1;
      } catch (err: unknown) {
        ctx.logger.warn(
          { trackingEventId: ev.id, err: err instanceof Error ? err.message : String(err) },
          'failed to requeue stale tracking event',
        );
      }
    }
  }
  result.noScanReminded = await remindNoScanLabels(prisma, now);
  if (Object.values(result).some((n) => n > 0)) {
    ctx.logger.info({ ...result }, 'carrier label daily sweep finished');
  }
  return result;
}
