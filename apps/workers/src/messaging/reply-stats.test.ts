import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@shopnetic/db';
import { computeReplyBucket, runMessagingReplyStats } from './reply-stats.js';

const hasDb = Boolean(process.env.DATABASE_URL);
const HOUR = 60 * 60 * 1000;

describe('computeReplyBucket (MS-P6)', () => {
  it('returns null for fewer than 5 turns', () => {
    expect(computeReplyBucket([])).toBeNull();
    expect(computeReplyBucket([10_000, 20_000, 30_000, 40_000])).toBeNull();
  });

  it('computes hand-checked medians for each bucket at >= 5 turns', () => {
    // <= 1h
    expect(computeReplyBucket([0.2 * HOUR, 0.5 * HOUR, 0.9 * HOUR, 2 * HOUR, 3 * HOUR])).toBe(
      'within_1h',
    );
    // <= 6h (within_few_hours)
    expect(computeReplyBucket([1 * HOUR, 2 * HOUR, 3 * HOUR, 8 * HOUR, 10 * HOUR])).toBe(
      'within_few_hours',
    );
    // <= 24h (within_day)
    expect(computeReplyBucket([5 * HOUR, 8 * HOUR, 12 * HOUR, 20 * HOUR, 30 * HOUR])).toBe(
      'within_day',
    );
    // > 24h (over_day)
    expect(computeReplyBucket([2 * HOUR, 10 * HOUR, 30 * HOUR, 40 * HOUR, 50 * HOUR])).toBe(
      'over_day',
    );
  });
});

describe.skipIf(!hasDb)('runMessagingReplyStats (scratch DB)', () => {
  let prisma: PrismaClient;
  const buyerId = randomUUID();
  const sellerAccId = randomUUID();
  const sellerId = randomUUID();
  const threadId = randomUUID();

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    await prisma.account.createMany({
      data: [
        { id: buyerId, email: `rs-b-${buyerId.slice(0, 6)}@test.local`, plane: 'marketplace' },
        {
          id: sellerAccId,
          email: `rs-s-${sellerAccId.slice(0, 6)}@test.local`,
          plane: 'marketplace',
        },
      ],
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccId,
        legalName: 'ReplyStats Seller',
        country: 'US',
        status: 'approved',
      },
    });
    await prisma.messageThread.create({
      data: {
        id: threadId,
        kind: 'pre_sale',
        buyerAccountId: buyerId,
        sellerId,
      },
    });
  });

  afterAll(async () => {
    await prisma.messageThread.deleteMany({ where: { id: threadId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: [buyerId, sellerAccId] } } });
    await prisma.$disconnect();
  });

  it('ignores 40-day-old turns, counts unanswered 30h turns, and writes seller.reply_bucket', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    const ago = (ms: number) => new Date(now.getTime() - ms);

    // 40-day-old fast turn -> ignored
    await prisma.messagingReplyStat.create({
      data: {
        threadId,
        buyerMessageAt: ago(40 * 24 * HOUR),
        sellerReplyAt: new Date(ago(40 * 24 * HOUR).getTime() + 60_000),
      },
    });

    // 4 fast answered turns (20m each) + 1 unanswered 30h turn = 5 turns total -> median 20m -> within_1h
    for (let i = 0; i < 4; i++) {
      const bAt = ago((i + 2) * 24 * HOUR);
      await prisma.messagingReplyStat.create({
        data: {
          threadId,
          buyerMessageAt: bAt,
          sellerReplyAt: new Date(bAt.getTime() + 20 * 60_000),
        },
      });
    }
    await prisma.messagingReplyStat.create({
      data: {
        threadId,
        buyerMessageAt: ago(30 * HOUR),
        sellerReplyAt: null,
      },
    });

    await runMessagingReplyStats(prisma, now);
    const updated = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(updated.replyBucket).toBe('within_1h');

    // Replace the 4 fast turns with slow 30h turns so unanswered 30h + 4 slow turns -> over_day
    await prisma.messagingReplyStat.deleteMany({ where: { threadId } });
    for (let i = 0; i < 4; i++) {
      const bAt = ago((i + 3) * 24 * HOUR);
      await prisma.messagingReplyStat.create({
        data: {
          threadId,
          buyerMessageAt: bAt,
          sellerReplyAt: new Date(bAt.getTime() + 30 * HOUR),
        },
      });
    }
    await prisma.messagingReplyStat.create({
      data: {
        threadId,
        buyerMessageAt: ago(30 * HOUR),
        sellerReplyAt: null,
      },
    });

    await runMessagingReplyStats(prisma, now);
    const overDay = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(overDay.replyBucket).toBe('over_day');
  });

  it('does not count unanswered turns of a blocked buyer or a locked conversation', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    await prisma.messagingReplyStat.deleteMany({ where: { threadId } });
    await prisma.messagingReplyStat.createMany({
      data: Array.from({ length: 5 }, (_, i) => ({
        threadId,
        buyerMessageAt: new Date(now.getTime() - (i + 2) * 24 * HOUR),
      })),
    });
    const bucket = async () => {
      await runMessagingReplyStats(prisma, now);
      return (await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } })).replyBucket;
    };
    expect(await bucket()).toBe('over_day');

    const block = await prisma.messagingBlock.create({
      data: { sellerId, buyerAccountId: buyerId, createdBy: sellerAccId },
    });
    expect(await bucket()).toBeNull();
    await prisma.messagingBlock.delete({ where: { id: block.id } });

    await prisma.messageThread.update({ where: { id: threadId }, data: { lockedAt: now } });
    expect(await bucket()).toBeNull();
  });
});
