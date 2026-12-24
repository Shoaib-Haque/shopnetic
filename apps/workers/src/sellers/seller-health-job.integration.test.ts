import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { SELLER_HEALTH_KEEP_DAYS, refreshSellerHealth } from './seller-health-job.js';

/** Writes rows for every seller: only on a database whose name contains "scratch". */
const scratch = (process.env['DATABASE_URL'] ?? '').includes('scratch');
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A fixed "now" far ahead, so only this test's parcels fall in the windows. */
const NOW = new Date('2031-05-20T06:00:00Z');
const TODAY = new Date('2031-05-20T00:00:00Z');
const at = (msBack: number) => new Date(NOW.getTime() - msBack);

interface Item {
  productId: string;
  variantId: string;
  offerId: string;
}

/** plan/53 SD0: nightly seller health counts (SD-P1) and levels (SD-P2). */
describe.skipIf(!scratch)('Seller health job (integration, plan/53 SD0)', () => {
  const prisma = getPrismaClient();
  const accounts: string[] = [];
  const orders: string[] = [];
  let sellerId = '';
  let item: Item;

  beforeAll(async () => {
    const items = await prisma.$queryRaw<Item[]>`
      SELECT p."id"::text AS "productId", v."id"::text AS "variantId", o."id"::text AS "offerId"
      FROM "inventory"."offer" o
      JOIN "catalog"."variant" v ON v."id" = o."variant_id"
      JOIN "catalog"."product" p ON p."id" = v."product_id"
      LIMIT 1`;
    if (!items[0]) throw new Error('scratch DB needs one offer (run the seed)');
    item = items[0];
    const ownerId = randomUUID();
    accounts.push(ownerId);
    await prisma.account.create({
      data: { id: ownerId, email: `owner-${ownerId}@sd0.test`, plane: 'marketplace' },
    });
    const seller = await prisma.seller.create({
      data: { accountId: ownerId, legalName: 'SD0 shop', country: 'US', status: 'approved' },
    });
    sellerId = seller.id;
  });

  afterAll(async () => {
    await prisma.disputeCase.deleteMany({ where: { sellerId } });
    await prisma.productReview.deleteMany({ where: { accountId: { in: accounts } } });
    await prisma.order.deleteMany({ where: { id: { in: orders } } });
    await prisma.sellerHealthDay.deleteMany({ where: { day: { gte: new Date('2030-01-01') } } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: accounts } } });
    await prisma.$disconnect();
  });

  const buyer = async () => {
    const id = randomUUID();
    accounts.push(id);
    await prisma.account.create({ data: { id, email: `b-${id}@sd0.test`, plane: 'marketplace' } });
    return id;
  };

  /** One order with one parcel of this seller; returns the parcel and its line. */
  const parcel = async (
    accountId: string,
    fields: {
      placedAt: Date;
      shipBy?: Date;
      pickedUpAt?: Date;
      cancelledBy?: 'seller' | 'buyer' | 'system';
      cancelReason?: 'cannot_fulfil' | 'late' | 'buyer_request' | 'hold_expired';
    },
  ) => {
    const orderId = randomUUID();
    orders.push(orderId);
    await prisma.order.create({
      data: {
        id: orderId,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: `o-${orderId}`,
        orderNumber: `SD0-${orderId.slice(0, 8)}`,
        paymentMethodType: 'card',
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        discountTotalMinor: 0n,
        grandTotalMinor: 1000n,
        shippingAddress: { state: 'CA' },
        placedAt: fields.placedAt,
      },
    });
    const sub = await prisma.subOrder.create({
      data: {
        orderId,
        sellerId,
        sellerNameSnapshot: 'SD0 shop',
        itemsSubtotalMinor: 1000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 1000n,
        createdAt: fields.placedAt,
        status: fields.cancelledBy ? 'cancelled' : fields.pickedUpAt ? 'picked_up' : 'confirmed',
        shipBy: fields.shipBy ?? null,
        pickedUpAt: fields.pickedUpAt ?? null,
        cancelledBy: fields.cancelledBy ?? null,
        cancelReason: fields.cancelReason ?? null,
        cancelledAt: fields.cancelledBy ? fields.placedAt : null,
        lines: {
          create: {
            offerId: item.offerId,
            variantId: item.variantId,
            productId: item.productId,
            titleSnapshot: { en: 'SD0 item' },
            qty: 1,
            unitPriceMinor: 1000n,
            lineTotalMinor: 1000n,
            taxMinor: 0n,
          },
        },
      },
      include: { lines: true },
    });
    return { orderId, subOrderId: sub.id, lineId: sub.lines[0]!.id };
  };

  it('counts ODR, LSR and CR per SD-P1 and rates the seller Poor', async () => {
    const b = await buyer();
    const placed = at(3 * DAY);
    // 16 shipped on time, 1 late: LSR 1/17.
    const shipped: { orderId: string; subOrderId: string; lineId: string }[] = [];
    for (let i = 0; i < 16; i += 1) {
      shipped.push(
        await parcel(b, { placedAt: placed, shipBy: at(DAY), pickedUpAt: at(DAY + HOUR) }),
      );
    }
    await parcel(b, { placedAt: placed, shipBy: at(2 * DAY), pickedUpAt: at(DAY) });
    // Cancels: seller and system-late count; buyer does not; hold expired is not an order.
    await parcel(b, { placedAt: placed, cancelledBy: 'seller', cancelReason: 'cannot_fulfil' });
    await parcel(b, { placedAt: placed, cancelledBy: 'system', cancelReason: 'late' });
    await parcel(b, { placedAt: placed, cancelledBy: 'buyer', cancelReason: 'buyer_request' });
    await parcel(b, { placedAt: placed, cancelledBy: 'system', cancelReason: 'hold_expired' });
    // Outside every window: placed 70 days ago.
    await parcel(b, { placedAt: at(70 * DAY) });

    // Defects: one open dispute, one withdrawn (not counted), one 1-star review.
    const disputeOn = async (p: { orderId: string; subOrderId: string }, withdrawn: boolean) =>
      prisma.disputeCase.create({
        data: {
          caseNumber: `SD0-${randomUUID().slice(0, 12)}`,
          orderId: p.orderId,
          subOrderId: p.subOrderId,
          buyerAccountId: b,
          sellerId,
          claimReason: 'not_received',
          disputedAmountMinor: 1000n,
          status: withdrawn ? 'withdrawn' : 'opened',
          sellerDeadlineAt: NOW,
        },
      });
    await disputeOn(shipped[0]!, false);
    await disputeOn(shipped[1]!, true);
    await prisma.productReview.create({
      data: {
        productId: item.productId,
        accountId: b,
        orderLineId: shipped[2]!.lineId,
        isVerifiedPurchase: true,
        rating: 1,
        title: 'Bad',
        body: 'Bad item',
      },
    });

    const r = await refreshSellerHealth({ prisma, now: NOW });
    expect(r.sellers).toBeGreaterThan(0);

    const row = await prisma.sellerHealthDay.findUniqueOrThrow({
      where: { sellerId_day: { sellerId, day: TODAY } },
    });
    // 17 shipped + 3 counted cancels = 20 orders; hold expired and the 70-day-old one left out.
    expect(row.odrOrders).toBe(20);
    expect(row.odrDefects).toBe(2);
    expect(row.lsrShipped).toBe(17);
    expect(row.lsrLate).toBe(1);
    expect(row.crOrders).toBe(20);
    expect(row.crCancelled).toBe(2);
    expect(row.vtrLabels).toBe(0);
    // ODR 10% > 1% → poor.
    expect(row.level).toBe('poor');
  });

  it('a rerun the same day replaces the row, and old rows are dropped', async () => {
    const old = new Date(TODAY.getTime() - (SELLER_HEALTH_KEEP_DAYS + 1) * DAY);
    await prisma.sellerHealthDay.create({
      data: {
        sellerId,
        day: old,
        level: 'good',
        odrDefects: 0,
        odrOrders: 0,
        lsrLate: 0,
        lsrShipped: 0,
        crCancelled: 0,
        crOrders: 0,
        vtrScanned: 0,
        vtrLabels: 0,
        returnRequests: 0,
        returnDelivered: 0,
      },
    });
    await refreshSellerHealth({ prisma, now: new Date(NOW.getTime() + HOUR) });
    expect(await prisma.sellerHealthDay.count({ where: { sellerId, day: TODAY } })).toBe(1);
    expect(await prisma.sellerHealthDay.count({ where: { sellerId, day: old } })).toBe(0);
  });
});
