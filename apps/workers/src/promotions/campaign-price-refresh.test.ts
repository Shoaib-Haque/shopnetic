import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@shopnetic/db';
import type { DomainEventJob } from '@shopnetic/events';
import { describe, expect, it, vi } from 'vitest';
import { toSearchIndexJob } from '../outbox/outbox-relay.js';
import { createCampaignPriceRefresh } from './campaign-price-refresh.js';

describe('campaign price refresh (plan/49 CM-T10)', () => {
  const offerId = randomUUID();
  const variantId = randomUUID();
  const job: DomainEventJob = {
    id: '42',
    sourceSchema: 'inventory',
    aggregateType: 'offer',
    aggregateId: offerId,
    eventType: 'campaign.offer_price_changed',
    payload: { offerId, variantId },
    createdAt: new Date().toISOString(),
  };
  const prisma = {} as PrismaClient;

  it('works out the buy box before it asks for the search document', async () => {
    const steps: string[] = [];
    const addBulk = vi.fn(async () => steps.push('search'));
    const recalculate = vi.fn(async () => void steps.push('buybox'));
    await createCampaignPriceRefresh(prisma, { addBulk }, recalculate)(job);
    expect(steps).toEqual(['buybox', 'search']);
    expect(addBulk).toHaveBeenCalledWith([
      expect.objectContaining({ data: expect.objectContaining({ action: 'upsert', variantId }) }),
    ]);
    // The relay must not index it on its own: that document would copy the old buy box price.
    expect(
      toSearchIndexJob(
        { aggregate_type: 'offer', aggregate_id: offerId, event_type: job.eventType },
        { offerId, variantId },
        job.createdAt,
      ),
    ).toBeNull();
  });

  it('a failed buy box fails the job, so it is tried again; other events do nothing', async () => {
    const addBulk = vi.fn();
    const fail = vi.fn().mockRejectedValue(new Error('db down'));
    const refresh = createCampaignPriceRefresh(prisma, { addBulk }, fail);
    await expect(refresh(job)).rejects.toThrow('db down');
    await refresh({ ...job, eventType: 'offer.updated' });
    expect(fail).toHaveBeenCalledTimes(1);
    expect(addBulk).not.toHaveBeenCalled();
  });
});
