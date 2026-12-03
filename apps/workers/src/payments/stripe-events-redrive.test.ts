import { describe, expect, it, vi } from 'vitest';
import {
  MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS,
  sweepStripeEventsRedrive,
} from './stripe-events-redrive.js';

describe('sweepStripeEventsRedrive (H2)', () => {
  it('queries processedAt: null and receivedAt <= now - 5m, enqueues eligible rows, skips exhausted rows with warn', async () => {
    const now = new Date('2026-12-02T12:10:00Z');
    let capturedWhere: unknown = null;
    let capturedOrderBy: unknown = null;
    const added: Array<{ name: string; data: unknown; opts: unknown }> = [];
    const removeSpy = vi.fn(async () => {});
    const warnSpy = vi.fn();

    const prisma = {
      providerEvent: {
        findMany: vi.fn(async (args: { where: unknown; orderBy: unknown }) => {
          capturedWhere = args.where;
          capturedOrderBy = args.orderBy;
          return [
            { id: 'pe_1', eventRef: 'evt_old_1', type: 'charge.dispute.created', attempts: 0 },
            { id: 'pe_2', eventRef: 'evt_failed_2', type: 'charge.updated', attempts: 5 },
            {
              id: 'pe_3',
              eventRef: 'evt_exhausted',
              type: 'charge.updated',
              attempts: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS,
            },
          ];
        }),
      },
    };

    const stripeEventsQueue = {
      add: vi.fn(async (name: string, data: unknown, opts: unknown) => {
        added.push({ name, data, opts });
      }),
      getJob: vi.fn(async (jobId: string) =>
        jobId === 'evt_failed_2' ? { isFailed: async () => true, remove: removeSpy } : undefined,
      ),
    };

    const res = await sweepStripeEventsRedrive({
      prisma: prisma as never,
      stripeEventsQueue,
      logger: { info: vi.fn(), warn: warnSpy },
      now,
    });

    expect(capturedWhere).toEqual({
      processedAt: null,
      receivedAt: { lte: new Date('2026-12-02T12:05:00Z') },
    });
    expect(capturedOrderBy).toEqual({ receivedAt: 'asc' });
    expect(res).toEqual({ scanned: 3, enqueued: 2, skippedMaxAttempts: 1 });
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(added.map((a) => a.data)).toEqual([
      { providerEventId: 'pe_1', eventRef: 'evt_old_1' },
      { providerEventId: 'pe_2', eventRef: 'evt_failed_2' },
    ]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
