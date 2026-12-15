import type { PrismaClient } from '@shopnetic/db';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { z } from 'zod';
import { recalculateBuybox } from '../catalog-import/recalculate-buybox.js';
import type { SearchIndexQueue } from '../outbox/outbox-relay.js';

const payloadSchema = z.object({ offerId: z.string().uuid(), variantId: z.string().uuid() });

/**
 * An offer's campaign price went on or off (plan/49 CM-T10). The order matters: the buy box first,
 * because the search document copies its price, then the index job. The live event for open product
 * pages follows in the processor. Every step may run twice.
 */
export function createCampaignPriceRefresh(
  prisma: PrismaClient,
  searchIndexQueue: SearchIndexQueue,
  recalculate: (prisma: PrismaClient, variantId: string) => Promise<void> = recalculateBuybox,
): (job: DomainEventJob) => Promise<void> {
  return async (job) => {
    if (job.eventType !== DomainEvent.CAMPAIGN_OFFER_PRICE_CHANGED) return;
    const parsed = payloadSchema.safeParse(job.payload);
    if (!parsed.success) return;
    const { variantId } = parsed.data;
    await recalculate(prisma, variantId);
    await searchIndexQueue.addBulk([
      {
        name: 'index',
        data: {
          action: 'upsert',
          variantId,
          sourceEvent: job.eventType,
          timestamp: new Date().toISOString(),
        },
        opts: {
          jobId: `search_campaign_${job.id}`,
          removeOnComplete: true,
          attempts: 5,
          backoff: { type: 'exponential', delay: 1000 },
        },
      },
    ]);
  };
}
