import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { anonymizedEmail } from '@shopnetic/contracts';
import { adjustPoints } from '@shopnetic/payments';
import { sweepBuyerDeletions } from './buyer-deletion-sweeper.js';

/** Anonymize is permanent: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');

describe.skipIf(!scratch)('Buyer deletion sweeper (integration, plan/43 BM3b)', () => {
  const prisma = getPrismaClient();
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const now = new Date();
  const storage = { deleteFile: vi.fn().mockResolvedValue(true) };
  const DAY = 86_400_000;

  async function scheduled(dueIn: number) {
    return prisma.account.create({
      data: {
        email: `itest-del-${randomUUID()}@test.local`,
        plane: 'marketplace',
        buyerStatus: 'deletion_scheduled',
        deletionDueAt: new Date(now.getTime() + dueIn),
      },
    });
  }

  async function openParcelFor(accountId: string) {
    return prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        subOrders: {
          create: [
            {
              sellerId: randomUUID(),
              sellerNameSnapshot: 'Shop',
              status: 'picked_up',
              itemsSubtotalMinor: 1000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 1000n,
              commissionBps: 1000,
              commissionMinor: 100n,
            },
          ],
        },
      },
      include: { subOrders: true },
    });
  }

  it('anonymizes due accounts, waits once for open parcels, leaves the rest', async () => {
    const due = await scheduled(-1000);
    await prisma.$transaction((tx) =>
      adjustPoints(tx, {
        accountId: due.id,
        points: 50,
        staffAccountId: randomUUID(),
        reason: 'it',
      }),
    );
    const waiting = await scheduled(-1000);
    const order = await openParcelFor(waiting.id);
    const notYet = await scheduled(DAY);

    // plan/48 MS-P3: the buyer's message files are deleted, the text stays.
    const shopOwner = await prisma.account.create({
      data: { email: `itest-del-shop-${randomUUID()}@test.local`, plane: 'marketplace' },
    });
    const shop = await prisma.seller.create({
      data: { accountId: shopOwner.id, legalName: 'itest', country: 'US', status: 'approved' },
    });
    const thread = await prisma.messageThread.create({
      data: { kind: 'pre_sale', buyerAccountId: due.id, sellerId: shop.id },
    });
    const storageKey = `messages/${thread.id}/photo.png`;
    const message = await prisma.message.create({
      data: {
        threadId: thread.id,
        senderKind: 'buyer',
        senderAccountId: due.id,
        body: 'See photo',
        attachments: {
          create: { storageKey, mime: 'image/png', bytes: 1, originalName: 'photo.png' },
        },
      },
    });

    const dispatch = vi.fn().mockResolvedValue(undefined);
    const deps = { prisma, storage, logger, dispatch, signInLink: 'http://x/en/login', now };
    const first = await sweepBuyerDeletions(deps);
    expect(first.failed).toBe(0);
    expect(storage.deleteFile).toHaveBeenCalledWith(storageKey);
    expect(
      await prisma.message.findUniqueOrThrow({
        where: { id: message.id },
        include: { attachments: true },
      }),
    ).toMatchObject({ body: 'See photo', attachments: [] });

    const gone = await prisma.account.findUniqueOrThrow({ where: { id: due.id } });
    expect(gone).toMatchObject({
      email: anonymizedEmail(due.id),
      buyerStatus: 'anonymized',
      status: 'anonymized',
      deletionDueAt: null,
    });
    expect(
      (await prisma.pointsAccount.findUniqueOrThrow({ where: { accountId: due.id } })).balance,
    ).toBe(0);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { targetId: due.id, action: 'buyer.anonymized' },
    });
    expect(audit.actorAccountId).toBeNull();
    expect(JSON.stringify(audit)).not.toContain(due.email);

    const mine = (id: string) =>
      dispatch.mock.calls.map(([j]) => j).filter((j) => j.accountIds[0] === id);
    expect(mine(due.id)).toEqual([
      expect.objectContaining({ eventKey: 'buyer.account_deletion.done', emailTo: due.email }),
    ]);
    expect(mine(waiting.id)).toEqual([
      expect.objectContaining({ eventKey: 'buyer.account_deletion.waiting' }),
    ]);
    expect(mine(waiting.id)[0]?.emailTo).toBeUndefined();
    expect(mine(notYet.id)).toEqual([]);
    expect(
      (await prisma.account.findUniqueOrThrow({ where: { id: waiting.id } })).buyerStatus,
    ).toBe('deletion_scheduled');

    // Second night: no second "waiting" email; nothing happens to the others.
    await sweepBuyerDeletions(deps);
    expect(mine(waiting.id)).toHaveLength(1);
    expect(mine(due.id)).toHaveLength(1);

    // The parcel is delivered: the next night anonymizes and sends "done".
    await prisma.subOrder.updateMany({
      where: { orderId: order.id },
      data: { status: 'delivered' },
    });
    await sweepBuyerDeletions(deps);
    expect(
      (await prisma.account.findUniqueOrThrow({ where: { id: waiting.id } })).buyerStatus,
    ).toBe('anonymized');
    expect(mine(waiting.id).map((j) => j.eventKey)).toEqual([
      'buyer.account_deletion.waiting',
      'buyer.account_deletion.done',
    ]);
  });

  it('an account kept by signing in is skipped', async () => {
    const kept = await scheduled(-1000);
    await prisma.account.update({
      where: { id: kept.id },
      data: { buyerStatus: 'active', deletionDueAt: null },
    });
    const dispatch = vi.fn().mockResolvedValue(undefined);
    await sweepBuyerDeletions({ prisma, storage, logger, dispatch, signInLink: 'x', now });
    expect(dispatch.mock.calls.filter(([j]) => j.accountIds[0] === kept.id)).toEqual([]);
    expect((await prisma.account.findUniqueOrThrow({ where: { id: kept.id } })).email).toBe(
      kept.email,
    );
  });
});
