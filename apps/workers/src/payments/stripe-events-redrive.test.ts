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
          ];
        }),
        count: vi.fn(async () => 1),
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
      attempts: { lt: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS },
    });
    expect(capturedOrderBy).toEqual({ receivedAt: 'asc' });
    expect(res).toEqual({ scanned: 2, enqueued: 2, skippedMaxAttempts: 1 });
    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(added.map((a) => a.data)).toEqual([
      { providerEventId: 'pe_1', eventRef: 'evt_old_1' },
      { providerEventId: 'pe_2', eventRef: 'evt_failed_2' },
    ]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('M1: 50 rows at max attempts do not starve a younger stuck row (attempts < max)', async () => {
    const now = new Date('2026-12-02T12:10:00Z');
    const added: Array<{ data: unknown }> = [];
    const warnSpy = vi.fn();
    const rowsInDb = [
      ...Array.from({ length: 50 }, (_, i) => ({
        id: `pe_max_${i}`,
        eventRef: `evt_max_${i}`,
        type: 'charge.updated',
        attempts: MAX_STRIPE_EVENT_REDRIVE_ATTEMPTS,
        receivedAt: new Date('2026-12-02T12:00:00Z'),
        processedAt: null,
      })),
      {
        id: 'pe_young',
        eventRef: 'evt_young',
        type: 'account.updated',
        attempts: 1,
        receivedAt: new Date('2026-12-02T12:04:00Z'),
        processedAt: null,
      },
    ];

    const prisma = {
      providerEvent: {
        findMany: vi.fn(
          async (args: {
            where: {
              processedAt: null;
              receivedAt: { lte: Date };
              attempts?: { lt?: number };
            };
            take: number;
          }) => {
            const lt = args.where.attempts?.lt;
            return rowsInDb
              .filter(
                (r) =>
                  r.processedAt === null &&
                  r.receivedAt <= args.where.receivedAt.lte &&
                  (lt === undefined || r.attempts < lt),
              )
              .slice(0, args.take);
          },
        ),
        count: vi.fn(
          async (args: {
            where: { processedAt: null; receivedAt: { lte: Date }; attempts: { gte: number } };
          }) =>
            rowsInDb.filter(
              (r) =>
                r.processedAt === null &&
                r.receivedAt <= args.where.receivedAt.lte &&
                r.attempts >= args.where.attempts.gte,
            ).length,
        ),
      },
    };

    const res = await sweepStripeEventsRedrive({
      prisma: prisma as never,
      stripeEventsQueue: {
        add: vi.fn(async (_name: string, data: unknown) => {
          added.push({ data });
        }),
      },
      logger: { info: vi.fn(), warn: warnSpy },
      now,
    });

    expect(res).toEqual({ scanned: 1, enqueued: 1, skippedMaxAttempts: 50 });
    expect(added.map((a) => a.data)).toEqual([
      { providerEventId: 'pe_young', eventRef: 'evt_young' },
    ]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
