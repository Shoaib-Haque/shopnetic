import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { FakePaymentProvider } from '@shopnetic/payments';
import { sweepDigitalCharges } from './digital-charge-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

/** plan/51 DG-T10, DG-T12: digital parts the API left uncharged, or whose charge was declined. */
describe.skipIf(!runDb)('Digital charge sweeper (integration)', () => {
  let prisma: PrismaClient;
  let sellerId = '';
  let productId = '';
  let variantId = '';
  let offerId = '';
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const provider = new FakePaymentProvider();
  const now = new Date();

  beforeAll(async () => {
    prisma = getPrismaClient();
    const stamp = randomUUID().slice(0, 8);
    const cat = await prisma.category.create({
      data: { slug: `dg3-cat-${stamp}`, nameI18n: { en: `DG3 ${stamp}` } },
    });
    const prod = await prisma.product.create({
      data: {
        titleI18n: { en: 'DG3 Game Key' },
        slug: `dg3-key-${stamp}`,
        currency: 'USD',
        status: 'active',
        categoryId: cat.id,
        kind: 'digital_key',
      },
    });
    productId = prod.id;
    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `DG3-${stamp}`,
        comboSignature: `DG3-${stamp}`,
        status: 'active',
      },
    });
    variantId = variant.id;
    const acc = await prisma.account.create({
      data: { email: `dg3-seller-${stamp}@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: acc.id,
        legalName: 'DG3 LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'DG3 Shop', slug: `dg3-shop-${stamp}` } },
      },
    });
    sellerId = seller.id;
    const staff = await prisma.account.create({
      data: { email: `dg3-staff-${stamp}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId,
        priceMinor: 1500n,
        currency: 'USD',
        status: 'active',
        digitalApprovedAt: new Date(),
        digitalApprovedBy: staff.id,
      },
    });
    offerId = offer.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  /** A placed card order with one digital key part, its key sold to the line, hold authorized. */
  async function seedPart(opts: { placedAt: Date; authRef: string }) {
    const buyer = await prisma.account.create({
      data: {
        email: `dg3-buyer-${randomUUID()}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-DG3-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyer.id,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        placedAt: opts.placedAt,
        itemsSubtotalMinor: 1500n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 124n,
        grandTotalMinor: 1624n,
        shippingAddress: {
          fullName: 'Buyer',
          line1: '1 Main St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'DG3 Shop',
            status: 'pending',
            kind: 'digital',
            itemsSubtotalMinor: 1500n,
            shippingMinor: 0n,
            taxMinor: 124n,
            totalMinor: 1624n,
            commissionBps: 1000,
            commissionMinor: 150n,
            lines: {
              create: {
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'DG3 Game Key' },
                qty: 1,
                unitPriceMinor: 1500n,
                lineTotalMinor: 1500n,
                taxMinor: 124n,
                changedMindReturnable: false,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const sub = order.subOrders[0]!;
    const key = await prisma.licenseKey.create({
      data: {
        offerId,
        valueEncrypted: 'test-cipher',
        valueHash: randomUUID(),
        last4: 'ABCD',
        status: 'sold',
        orderLineId: sub.lines[0]!.id,
        soldAt: opts.placedAt,
      },
    });
    await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub.id,
        provider: 'fake',
        providerRef: opts.authRef,
        amountMinor: 1624n,
        status: 'authorized',
        authExpiresAt: new Date(now.getTime() + 6 * 86_400_000),
      },
    });
    return { subId: sub.id, keyId: key.id, lineId: sub.lines[0]!.id };
  }

  it('charges a part the API left, releases it, and leaves a fresh one to the API', async () => {
    const old = await seedPart({
      placedAt: new Date(now.getTime() - 5 * 60_000),
      authRef: `fake_auth_${randomUUID()}`,
    });
    const fresh = await seedPart({
      placedAt: new Date(now.getTime() - 30_000),
      authRef: `fake_auth_${randomUUID()}`,
    });
    await sweepDigitalCharges({ prisma, provider, logger, now });

    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: old.subId } });
    expect(part.status).toBe('delivered');
    expect(part.deliveredAt).not.toBeNull();
    const capture = await prisma.paymentCapture.findUniqueOrThrow({
      where: { subOrderId: old.subId },
    });
    expect(capture).toMatchObject({ status: 'succeeded', amountMinor: 1624n });
    const access = await prisma.digitalAccess.findMany({ where: { orderLineId: old.lineId } });
    expect(access).toMatchObject([{ kind: 'key', licenseKeyId: old.keyId, endsAt: null }]);
    const released = await prisma.orderOutbox.count({
      where: { aggregateId: old.subId, eventType: DomainEvent.DIGITAL_RELEASED },
    });
    expect(released).toBe(1);

    expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: fresh.subId } })).status).toBe(
      'pending',
    );

    // A second run releases nothing again.
    await sweepDigitalCharges({ prisma, provider, logger, now });
    expect(await prisma.digitalAccess.count({ where: { orderLineId: old.lineId } })).toBe(1);
  });

  it('a declined charge cancels only that part and frees its key (DG-T12)', async () => {
    const declined = await seedPart({
      placedAt: new Date(now.getTime() - 5 * 60_000),
      authRef: `fake_auth_capturedeclined_${randomUUID()}`,
    });
    await sweepDigitalCharges({ prisma, provider, logger, now });

    const part = await prisma.subOrder.findUniqueOrThrow({ where: { id: declined.subId } });
    expect(part).toMatchObject({ status: 'cancelled', cancelReason: 'capture_failed' });
    expect(
      await prisma.licenseKey.findUniqueOrThrow({ where: { id: declined.keyId } }),
    ).toMatchObject({
      status: 'free',
      orderLineId: null,
    });
    expect(await prisma.digitalAccess.count({ where: { orderLineId: declined.lineId } })).toBe(0);
    const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
      where: { subOrderId: declined.subId },
    });
    expect(auth.status).toBe('voided');
    const cancelled = await prisma.orderOutbox.count({
      where: { aggregateId: declined.subId, eventType: DomainEvent.SUBORDER_CANCELLED },
    });
    expect(cancelled).toBe(1);
  });
});
