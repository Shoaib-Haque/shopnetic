import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaClient } from '@shopnetic/db';

const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)('Messaging MS0 DB schema & constraints (integration)', () => {
  let prisma: PrismaClient;
  let buyerId: string;
  let sellerAccountId: string;
  let sellerId: string;
  let orderId: string;
  let subOrderId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();

    buyerId = randomUUID();
    sellerAccountId = randomUUID();
    sellerId = randomUUID();
    orderId = randomUUID();
    subOrderId = randomUUID();

    await prisma.account.create({
      data: {
        id: buyerId,
        email: `ms0-buyer-${buyerId.slice(0, 8)}@test.local`,
        plane: 'marketplace',
      },
    });
    await prisma.account.create({
      data: {
        id: sellerAccountId,
        email: `ms0-seller-${sellerAccountId.slice(0, 8)}@test.local`,
        plane: 'marketplace',
      },
    });
    await prisma.seller.create({
      data: {
        id: sellerId,
        accountId: sellerAccountId,
        legalName: 'MS0 Test Seller',
        country: 'US',
        status: 'approved',
      },
    });
    await prisma.order.create({
      data: {
        id: orderId,
        orderNumber: `SN-MS0-${orderId.slice(0, 8)}`,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: orderId,
        currency: 'USD',
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        paymentMethodType: 'card',
        shippingAddress: { fullName: 'Test Buyer' },
      },
    });
    await prisma.subOrder.create({
      data: {
        id: subOrderId,
        orderId,
        sellerId,
        sellerNameSnapshot: 'MS0 Test Seller',
        itemsSubtotalMinor: 1000n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 1000n,
      },
    });
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "messaging"."thread" WHERE "buyer_account_id" = $1::uuid`,
      buyerId,
    );
    await prisma.subOrder.deleteMany({ where: { id: subOrderId } });
    await prisma.order.deleteMany({ where: { id: orderId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    await prisma.account.deleteMany({ where: { id: { in: [buyerId, sellerAccountId] } } });
    await prisma.$disconnect();
  });

  it('refuses a second pre_sale thread for the same buyer + seller', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    await prisma.$executeRawUnsafe(
      `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id")
       VALUES ($1::uuid, 'pre_sale', $2::uuid, $3::uuid)`,
      t1,
      buyerId,
      sellerId,
    );

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id")
         VALUES ($1::uuid, 'pre_sale', $2::uuid, $3::uuid)`,
        t2,
        buyerId,
        sellerId,
      ),
    ).rejects.toThrow(/23505|already exists/i);
  });

  it('refuses a second order thread for the same sub_order_id', async () => {
    const t1 = randomUUID();
    const t2 = randomUUID();
    await prisma.$executeRawUnsafe(
      `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id", "sub_order_id")
       VALUES ($1::uuid, 'order', $2::uuid, $3::uuid, $4::uuid)`,
      t1,
      buyerId,
      sellerId,
      subOrderId,
    );

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id", "sub_order_id")
         VALUES ($1::uuid, 'order', $2::uuid, $3::uuid, $4::uuid)`,
        t2,
        buyerId,
        sellerId,
        subOrderId,
      ),
    ).rejects.toThrow(/23505|already exists/i);
  });

  it('refuses an order thread without sub_order_id', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id", "sub_order_id")
         VALUES ($1::uuid, 'order', $2::uuid, $3::uuid, NULL)`,
        randomUUID(),
        buyerId,
        sellerId,
      ),
    ).rejects.toThrow(/thread_kind_sub_order_chk|check/i);
  });

  it('refuses a 2,001-char message body and a system message with a sender_account_id', async () => {
    const threadId = randomUUID();
    await prisma
      .$executeRawUnsafe(
        `INSERT INTO "messaging"."thread" ("id", "kind", "buyer_account_id", "seller_id", "sub_order_id")
       VALUES ($1::uuid, 'order', $2::uuid, $3::uuid, NULL) ON CONFLICT DO NOTHING`,
        threadId,
        buyerId,
        sellerId,
      )
      .catch(() => {});

    // Use the existing pre_sale thread for message constraint checks
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT "id" FROM "messaging"."thread" WHERE "buyer_account_id" = $1::uuid LIMIT 1`,
      buyerId,
    );
    const existingThreadId = rows[0]!.id;

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "messaging"."message" ("id", "thread_id", "sender_kind", "sender_account_id", "body")
         VALUES ($1::uuid, $2::uuid, 'buyer', $3::uuid, $4)`,
        randomUUID(),
        existingThreadId,
        buyerId,
        'a'.repeat(2001),
      ),
    ).rejects.toThrow(/message_body_len_chk|check/i);

    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO "messaging"."message" ("id", "thread_id", "sender_kind", "sender_account_id", "body")
         VALUES ($1::uuid, $2::uuid, 'system', $3::uuid, 'System line')`,
        randomUUID(),
        existingThreadId,
        buyerId,
      ),
    ).rejects.toThrow(/message_sender_kind_account_chk|check/i);
  });
});
