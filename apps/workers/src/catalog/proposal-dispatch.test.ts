import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import type { DomainEventJob } from '@shopnetic/events';
import { buildProposalDispatchJobs, isProposalDispatchEvent } from './proposal-dispatch.js';

const event = (eventType: string): DomainEventJob => ({
  id: 'event-1',
  sourceSchema: 'catalog',
  aggregateType: 'product',
  aggregateId: 'product-1',
  eventType,
  payload: { rejectionNote: 'blurry photo' },
  createdAt: '2026-12-29T10:00:00.000Z',
});
const db = (product: object | null, seller: object | null = { accountId: 'a1', deletedAt: null }) =>
  ({
    product: { findUnique: vi.fn().mockResolvedValue(product) },
    seller: { findUnique: vi.fn().mockResolvedValue(seller) },
  }) as object as PrismaClient;
const proposed = {
  titleI18n: { en: 'Blue lamp' },
  slug: 'blue-lamp',
  deletedAt: null,
  proposedBySellerId: 's1',
};

describe('buildProposalDispatchJobs', () => {
  it.each([
    ['product.approved', 'seller.proposal_approved'],
    ['product.rejected', 'seller.proposal_refused'],
  ])('%s rings once for the shop, without the note of staff', async (type, eventKey) => {
    const jobs = await buildProposalDispatchJobs(event(type), db(proposed));
    expect(jobs).toEqual([
      {
        eventId: 'proposal_event-1',
        eventKey,
        accountIds: ['a1'],
        payload: { productTitle: 'Blue lamp', _inAppPayload: { productTitle: 'Blue lamp' } },
      },
    ]);
  });

  it('nobody is told about a product of our own, a deleted one or a shop that is gone', async () => {
    const approved = event('product.approved');
    for (const prisma of [
      db({ ...proposed, proposedBySellerId: null }),
      db({ ...proposed, deletedAt: new Date() }),
      db(null),
      db(proposed, null),
    ])
      expect(await buildProposalDispatchJobs(approved, prisma)).toEqual([]);
  });

  it('other product events are not for it', () => {
    expect(isProposalDispatchEvent('product.updated')).toBe(false);
  });
});
