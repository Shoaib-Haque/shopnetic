import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import {
  adminCashHandinSchema,
  cashHolderSchema,
  codBlockSchema,
  deliveryParcelSchema,
  myCashSchema,
  type DeliveryAttemptReason,
} from '@shopnetic/contracts';
import { accountBalance, FakePaymentProvider } from '@shopnetic/payments';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CashService } from './cash.service.js';
import { codStatus } from './cod.js';
import { CodBlocksService } from './cod-blocks.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { DeliveryService } from './delivery.service.js';
import { generateParcelCode } from './parcel-code.js';

const url = process.env['DATABASE_URL'];
/** Delivered cash is in the ledger for good, so only in CI or on a throw-away database. */
const mayRun =
  url !== undefined && (process.env['CI'] === 'true' || new URL(url).pathname.includes('scratch'));

describe.skipIf(!mayRun)('Cash on delivery (integration)', () => {
  const prisma = getPrismaClient();
  const pr = prisma as PrismaService;
  const payments = new PaymentOperationsService(pr, new FakePaymentProvider());
  const codes = new DeliveryCodeService(pr, new SecretBoxService({ NODE_ENV: 'test' } as ApiEnv));
  const delivery = new DeliveryService(pr, payments, codes);
  const cash = new CashService(pr, payments);
  const blocks = new CodBlocksService(pr);
  const meta = {};

  async function account(plane: 'staff' | 'marketplace'): Promise<string> {
    const { id } = await prisma.account.create({
      data: {
        email: `itest-cod-${randomUUID()}@shopnetic.test`,
        plane,
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    return id;
  }
  async function staff(): Promise<Actor> {
    return {
      accountId: await account('staff'),
      plane: 'staff',
      grants: [
        {
          role: 'DELIVERY_STAFF',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.ORDER_DELIVER, Permission.CASH_RECEIVE],
        },
      ],
    };
  }

  async function parcel(
    courier: Actor,
    buyer: string,
    method: 'cod' | 'card' = 'cod',
    walletPaidMinor = 0n,
  ) {
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-IT-${randomUUID().slice(0, 8)}`,
        accountId: buyer,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: method,
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: randomUUID(),
            sellerNameSnapshot: 'itest',
            status: 'picked_up',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: 200n,
            walletPaidMinor,
          },
        },
      },
      include: { subOrders: true },
    });
    const id = order.subOrders[0]?.id ?? '';
    await prisma.parcel.create({
      data: {
        // The box gets the id of its part, so the tests need only one id.
        id,
        subOrderId: id,
        status: 'picked_up',
        parcelCode: generateParcelCode(),
        assignedTo: courier.accountId,
      },
    });
    return id;
  }
  const status = async (id: string) =>
    (await prisma.subOrder.findUniqueOrThrow({ where: { id } })).status;
  const pay = (courier: Actor, id: string, cashMinor = 2704) =>
    delivery.deliver(courier, id, { receivedBy: 'Jane', cashMinor }, meta);

  async function fail(courier: Actor, id: string, reasons: DeliveryAttemptReason[]): Promise<void> {
    for (const [i, reason] of reasons.entries()) {
      // The waiting time between two visits is over.
      await prisma.deliveryAttempt.updateMany({
        where: { parcel: { subOrderId: id } },
        data: { createdAt: new Date(Date.now() - 86_400_000) },
      });
      await delivery.attemptFailed(courier, id, { attemptNo: i + 1, reason }, meta);
    }
  }

  it('cash plus wallet: the driver takes only the rest (plan/47 RT4)', async () => {
    const courier = await staff();
    const id = await parcel(courier, await account('marketplace'), 'cod', 1000n);
    const view = deliveryParcelSchema.parse(await delivery.get(courier, id));
    expect(view).toMatchObject({ cashMinor: 1704, walletPaidAll: false });

    // The full total is not the amount any more.
    await expect(pay(courier, id, 2704)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await pay(courier, id, 1704);
    expect(await status(id)).toBe('delivered');
    const collected = await prisma.cashCollection.findMany({ where: { subOrderId: id } });
    expect(collected.map((c) => c.amountMinor)).toEqual([1704n]);
    const mine = myCashSchema.parse(await cash.mine(courier));
    expect(mine).toMatchObject({ totalMinor: 1704, parcelCount: 1 });
  });

  it('wallet paid it all: no cash, delivered with the buyer code (plan/47 RT4)', async () => {
    const courier = await staff();
    const id = await parcel(courier, await account('marketplace'), 'cod', 2704n);
    const view = deliveryParcelSchema.parse(await delivery.get(courier, id));
    expect(view).toMatchObject({ cashMinor: null, walletPaidAll: true });

    await expect(pay(courier, id, 2704)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const code = (await codes.forBuyer([id])).get(id);
    expect(code).toMatch(/^\d{6}$/);
    await delivery.deliver(courier, id, { receivedBy: 'Jane', code: code ?? '' }, meta);
    expect(await status(id)).toBe('delivered');
    const row = await prisma.parcel.findUniqueOrThrow({ where: { id } });
    expect(row.proofType).toBe('code');
    expect(await prisma.cashCollection.count({ where: { subOrderId: id } })).toBe(0);
    // The sale is still posted at delivery.
    const events = await prisma.orderEvent.findMany({
      where: { subOrderId: id, type: 'payment_cash_collected' },
    });
    expect(events).toHaveLength(1);
    const mine = myCashSchema.parse(await cash.mine(courier));
    expect(mine).toMatchObject({ totalMinor: 0, parcelCount: 0 });
  });

  it('delivers with the exact cash only, once', async () => {
    const courier = await staff();
    const id = await parcel(courier, await account('marketplace'));
    const view = deliveryParcelSchema.parse(await delivery.get(courier, id));
    expect(view.cashMinor).toBe(2704);

    for (const wrong of [2703, 2705]) {
      await expect(pay(courier, id, wrong)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    }
    await expect(
      delivery.deliver(courier, id, { receivedBy: 'Jane', withoutCodeReason: 'no phone' }, meta),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await status(id)).toBe('picked_up');

    await Promise.all([pay(courier, id), pay(courier, id)]);
    expect(await status(id)).toBe('delivered');
    const row = await prisma.parcel.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ proofType: 'cod_cash', receivedBy: 'Jane', flaggedAt: null });
    const mine = myCashSchema.parse(await cash.mine(courier));
    expect(mine).toMatchObject({ totalMinor: 2704, parcelCount: 1, handins: [] });
    const held = await accountBalance(prisma, `cash_with_staff:${courier.accountId}`);
    expect(held.debitMinor - held.creditMinor).toBe(2704n);
  });

  it('a card parcel is never paid in cash', async () => {
    const courier = await staff();
    const id = await parcel(courier, await account('marketplace'), 'card');
    expect((await delivery.get(courier, id)).cashMinor).toBeNull();
    await expect(pay(courier, id)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await prisma.cashCollection.count({ where: { subOrderId: id } })).toBe(0);
  });

  it('somebody else cannot deliver it or see its cash', async () => {
    const courier = await staff();
    const other = await staff();
    const id = await parcel(courier, await account('marketplace'));
    await expect(pay(other, id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
    expect((await cash.mine(other)).totalMinor).toBe(0);
  });

  it('hand-in: own cash and an old amount refused, difference kept, repeat is one', async () => {
    const courier = await staff();
    const office = await staff();
    const buyer = await account('marketplace');
    await pay(courier, await parcel(courier, buyer));
    const body = {
      id: randomUUID(),
      staffAccountId: courier.accountId,
      expectedMinor: 2704,
      receivedMinor: 2700,
      note: 'four cents missing',
    };
    await expect(cash.receive(courier, body, meta)).rejects.toMatchObject({
      code: 'OWN_CASH',
      status: 403,
    });
    const holder = (await cash.holders(office)).find((h) => h.staff.id === courier.accountId);
    expect(cashHolderSchema.parse(holder)).toMatchObject({ totalMinor: 2704, own: false });

    // One more parcel was paid while the office was counting.
    await pay(courier, await parcel(courier, buyer));
    await expect(cash.receive(office, body, meta)).rejects.toMatchObject({ code: 'CONFLICT' });

    const now = { ...body, expectedMinor: 5408 };
    const [a, b] = [await cash.receive(office, now, meta), await cash.receive(office, now, meta)];
    expect(adminCashHandinSchema.parse(a)).toMatchObject({
      differenceMinor: -2708,
      note: 'four cents missing',
    });
    expect(b).toEqual(a);
    expect(await prisma.auditEvent.count({ where: { targetId: body.id } })).toBe(1);
    const mine = await cash.mine(courier);
    expect(mine).toMatchObject({ totalMinor: 0, parcelCount: 0 });
    expect(mine.handins[0]).not.toHaveProperty('note');
    expect((await cash.handins({ limit: 5 })).data.map((h) => h.id)).toContain(body.id);
    expect((await cash.holders(office)).some((h) => h.staff.id === courier.accountId)).toBe(false);
  });

  it('only parcels the buyer did not take count', async () => {
    const courier = await staff();
    const buyer = await account('marketplace');
    const unpaid = () => prisma.codUnpaid.count({ where: { accountId: buyer } });

    await fail(courier, await parcel(courier, buyer), ['damaged']);
    await fail(courier, await parcel(courier, buyer), ['wrong_address']);
    await fail(courier, await parcel(courier, buyer), ['nobody_home', 'nobody_home', 'unsafe']);
    await fail(courier, await parcel(courier, buyer), ['nobody_home', 'nobody_home']);
    expect(await unpaid()).toBe(0);

    await fail(courier, await parcel(courier, buyer), ['nobody_home', 'unsafe', 'nobody_home']);
    expect(await unpaid()).toBe(1);
    expect(await codStatus(prisma, buyer, 100n, undefined, new Map())).toBe('available');
    // Sent twice, counted once.
    const refused = await parcel(courier, buyer);
    await fail(courier, refused, ['refused']);
    await delivery.attemptFailed(courier, refused, { attemptNo: 1, reason: 'refused' }, meta);
    expect(await unpaid()).toBe(2);
    expect(await codStatus(prisma, buyer, 100n, undefined, new Map())).toBe('blocked');
  });

  it('an admin lifts the block for the parcels seen, once', async () => {
    const courier = await staff();
    const admin = await staff();
    const buyer = await account('marketplace');
    for (let i = 0; i < 2; i++) await fail(courier, await parcel(courier, buyer), ['refused']);
    const find = async () => (await blocks.list()).find((b) => b.account.id === buyer);
    const block = codBlockSchema.parse(await find());
    const body = { parcelIds: block.parcels.map((p) => p.id), note: 'called the buyer' };

    // A third one the admin has not seen.
    const third = await parcel(courier, buyer);
    await fail(courier, third, ['refused']);
    await blocks.clear(admin, buyer, body, meta);
    expect(await find()).toBeUndefined();
    expect(await codStatus(prisma, buyer, 100n, undefined, new Map())).toBe('available');
    expect(await prisma.codUnpaid.count({ where: { accountId: buyer, clearedAt: null } })).toBe(1);
    await expect(blocks.clear(admin, buyer, body, meta)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await expect(
      blocks.clear(admin, randomUUID(), { ...body, parcelIds: [third] }, meta),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(
      await prisma.auditEvent.count({
        where: { targetId: buyer, action: 'orders.cod_block_cleared' },
      }),
    ).toBe(1);
  });
});
