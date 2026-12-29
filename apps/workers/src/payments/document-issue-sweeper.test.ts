import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@shopnetic/db';
import { findDocumentCandidates } from '@shopnetic/payments';
import { sweepDocumentIssues, type DocumentIssueQueue } from './document-issue-sweeper.js';

vi.mock('@shopnetic/payments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shopnetic/payments')>();
  return {
    ...actual,
    findDocumentCandidates: vi.fn(),
  };
});

describe('sweepDocumentIssues bad candidate isolation (RV-134)', () => {
  it('skips and logs a candidate with null dueSince while continuing to queue valid candidates', async () => {
    const badSubOrderId = randomUUID();
    const goodSubOrderId = randomUUID();

    const badCandidate = {
      kind: 'invoice' as const,
      subOrderId: badSubOrderId,
      refundId: null,
      // Runtime anomaly from raw SQL (captured payment with null succeeded_at)
      dueSince: new Date('2026-12-29T08:00:00Z'),
    };
    Reflect.set(badCandidate, 'dueSince', null);

    vi.mocked(findDocumentCandidates).mockResolvedValueOnce([
      badCandidate,
      {
        kind: 'invoice',
        subOrderId: goodSubOrderId,
        refundId: null,
        dueSince: new Date('2026-12-29T08:00:00Z'),
      },
    ]);

    const queue: DocumentIssueQueue = {
      getJob: vi.fn().mockResolvedValue(undefined),
      add: vi.fn().mockResolvedValue(undefined),
    };
    const logger = { info: vi.fn(), warn: vi.fn() };
    const prisma = {} as object as PrismaClient;

    const result = await sweepDocumentIssues({
      prisma,
      queue,
      logger,
      now: new Date('2026-12-29T08:10:00Z'),
    });

    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'issue',
      { kind: 'invoice', subOrderId: goodSubOrderId },
      expect.any(Object),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'invoice', ourRef: badSubOrderId }),
      expect.stringContaining('dueSince'),
    );
    expect(result).toEqual({ queued: 1, flagged: 0 });
  });
});
