import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import { recalculateSellerRatings, sellerIdForOrderLine } from './rating.js';

describe.skipIf(!mayUseDatabase())('Seller rating (integration, plan/43 BM-D6)', () => {
  const prisma = getPrismaClient();
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date();

  async function seller(): Promise<string> {
    const s = await prisma.seller.create({
      data: {
        accountId: randomUUID(),
        legalName: 'itest rating',
        country: 'US',
        status: 'approved',
      },
    });
    return s.id;
  }

  /** One delivered order line of `sellerId`, ready for a review. */
  async function line(sellerId: string): Promise<string> {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'itest',
            status: 'delivered',
            itemsSubtotalMinor: 1000n,
            shippingMinor: 0n,
            taxMinor: 0n,
            totalMinor: 1000n,
            lines: {
              create: {
                offerId: randomUUID(),
                variantId: randomUUID(),
                productId: randomUUID(),
                titleSnapshot: { en: 'itest' },
                qty: 1,
                unitPriceMinor: 1000n,
                lineTotalMinor: 1000n,
                taxMinor: 0n,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    return order.subOrders[0]?.lines[0]?.id ?? '';
  }

  async function review(
    orderLineId: string | null,
    rating: number,
    o: { status?: 'published' | 'hidden'; verified?: boolean; daysAgo?: number } = {},
  ): Promise<string> {
    const r = await prisma.productReview.create({
      data: {
        productId: randomUUID(),
        accountId: randomUUID(),
        orderLineId,
        isVerifiedPurchase: o.verified ?? true,
        rating,
        title: 'itest',
        body: 'itest body',
        status: o.status ?? 'published',
        createdAt: new Date(now.getTime() - (o.daysAgo ?? 1) * DAY),
      },
    });
    return r.id;
  }

  const read = async (id: string) => {
    const s = await prisma.seller.findUniqueOrThrow({ where: { id } });
    return { avg: Number(s.ratingAvg), count: s.ratingCount, updatedAt: s.updatedAt };
  };

  it('counts published verified reviews of the last 12 months only', async () => {
    const s = await seller();
    await review(await line(s), 5);
    await review(await line(s), 4);
    await review(await line(s), 4);
    await review(await line(s), 1, { status: 'hidden' });
    await review(await line(s), 1, { verified: false });
    await review(await line(s), 1, { daysAgo: 400 });
    await review(await line(await seller()), 1); // another seller's parcel

    expect(await recalculateSellerRatings(prisma, s, now)).toBe(1);
    expect(await read(s)).toMatchObject({ avg: 4.33, count: 3 });
  });

  it('does not touch updated_at, and writes nothing when the numbers are the same', async () => {
    const s = await seller();
    const before = await read(s);
    await review(await line(s), 3);
    expect(await recalculateSellerRatings(prisma, s, now)).toBe(1);
    expect(await recalculateSellerRatings(prisma, s, now)).toBe(0);
    const after = await read(s);
    expect(after).toMatchObject({ avg: 3, count: 1 });
    expect(after.updatedAt.toISOString()).toBe(before.updatedAt.toISOString());
  });

  it('nightly run: a review leaving the window drops out, and a hidden one back to zero', async () => {
    const s = await seller();
    const old = await review(await line(s), 5, { daysAgo: 360 });
    await recalculateSellerRatings(prisma, null, now);
    expect(await read(s)).toMatchObject({ avg: 5, count: 1 });

    // Ten days on, the review is older than the window.
    await recalculateSellerRatings(prisma, null, new Date(now.getTime() + 10 * DAY));
    expect(await read(s)).toMatchObject({ avg: 0, count: 0 });

    await prisma.productReview.update({ where: { id: old }, data: { status: 'hidden' } });
    expect(await recalculateSellerRatings(prisma, null, now)).toBeGreaterThanOrEqual(0);
    expect(await read(s)).toMatchObject({ avg: 0, count: 0 });
  });

  it('finds the seller of an order line', async () => {
    const s = await seller();
    expect(await sellerIdForOrderLine(prisma, await line(s))).toBe(s);
    expect(await sellerIdForOrderLine(prisma, null)).toBeNull();
    expect(await sellerIdForOrderLine(prisma, randomUUID())).toBeNull();
  });
});
