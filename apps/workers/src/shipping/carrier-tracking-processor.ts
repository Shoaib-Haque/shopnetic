import type { CarrierTrackingJob } from '@shopnetic/events';
import { processTrackingEvent, type PaymentContext } from '@shopnetic/payments';

/**
 * Processes one `carrier-tracking` job (plan/50 SH-T60, SH-T62). Records failure count and error
 * message on the `shipping.tracking_event` row so BullMQ retries can be inspected.
 */
export async function processCarrierTrackingJob(
  ctx: PaymentContext,
  job: CarrierTrackingJob,
  now: Date = new Date(),
  runEvent: typeof processTrackingEvent = processTrackingEvent,
): Promise<void> {
  try {
    await runEvent(ctx, job.trackingEventId, now);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    await ctx.prisma.trackingEvent
      .update({
        where: { id: job.trackingEventId },
        data: {
          tries: { increment: 1 },
          error: message.slice(0, 255),
        },
      })
      .catch(() => {});
    throw err;
  }
}
