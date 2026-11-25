import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { FakePaymentProvider, type OperationResult } from '@shopnetic/payments';
import { deliveryListQuerySchema, deliveryParcelSchema } from '@shopnetic/contracts';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DeliveryService } from './delivery.service.js';
import { generateParcelCode } from './parcel-code.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};

/** Never succeeds: a successful capture would leave ledger rows that cannot be deleted. */
class DecliningProvider extends FakePaymentProvider {
  answer: 'declined' | 'hang' = 'declined';
  override async capture(): Promise<OperationResult> {
    if (this.answer === 'hang') throw new Error('no answer');
    return { status: 'failed', code: 'card_declined' };
  }
}

describe.skipIf(!hasDb)('Delivery (integration)', () => {
  let prisma: PrismaClient;
  let provider: DecliningProvider;
  let service: DeliveryService;
  const stamp = `itest-dl-${randomUUID().slice(0, 8)}`;
  const orderIds: string[] = [];
  const subIds: string[] = [];
  let anna: Actor;
  let ben: Actor;
  let sellerId: string;
  let sellerAccountId: string;
  let offerId: string;
  let stockId: string;
  let categoryId: string;
  let productId: string;
  let variantId: string;

  async function staff(name: string): Promise<Actor> {
    const { id } = await prisma.account.create({
      data: { email: `${stamp}-${name}@shopnetic.test`, plane: 'staff', status: 'active' },
    });
    return {
      accountId: id,
      plane: 'staff',
      grants: [
        {
          role: 'DELIVERY_STAFF',
          scopeType: 'global',
          scopeId: null,
          permissions: [Permission.ORDER_DELIVER],
        },
      ],
    };
  }

  beforeAll(async () => {
    prisma = getPrismaClient();
    const pr = prisma as PrismaService;
    provider = new DecliningProvider();
    service = new DeliveryService(pr, new PaymentOperationsService(pr, provider));
    anna = await staff('anna');
    ben = await staff('ben');
    const account = await prisma.account.create({
      data: { email: `${stamp}-s@shopnetic.test`, plane: 'marketplace', status: 'active' },
    });
    sellerAccountId = account.id;
    const seller = await prisma.seller.create({
      data: {
        accountId: account.id,
        legalName: stamp,
        type: 'business',
        country: 'US',
        status: 'approved',
      },
    });
    sellerId = seller.id;
    categoryId = (await prisma.category.create({ data: { nameI18n: { en: stamp }, slug: stamp } }))
      .id;
    productId = (
      await prisma.product.create({
        data: { titleI18n: { en: stamp }, slug: stamp, categoryId, status: 'active' },
      })
    ).id;
    variantId = (
      await prisma.variant.create({
        data: { productId, skuCode: stamp, comboSignature: stamp, status: 'active' },
      })
    ).id;
    offerId = (
      await prisma.offer.create({
        data: { variantId, sellerId, priceMinor: 1999n, currency: 'USD', status: 'active' },
      })
    ).id;
    const warehouse = await prisma.warehouse.create({
      data: {
        sellerId,
        name: 'Austin store',
        address: {
          street: '1 Congress Ave',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    stockId = (
      await prisma.stock.create({ data: { offerId, warehouseId: warehouse.id, onHand: 5 } })
    ).id;
  });

  afterAll(async () => {
    await prisma.paymentCapture.deleteMany({ where: { subOrderId: { in: subIds } } });
    await prisma.paymentAuthorization.deleteMany({ where: { subOrderId: { in: subIds } } });
    await prisma.orderOutbox.deleteMany({ where: { aggregateId: { in: subIds } } });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    await prisma.stockReservation.deleteMany({ where: { stockId } });
    await prisma.offer.deleteMany({ where: { id: offerId } });
    await prisma.variant.deleteMany({ where: { id: variantId } });
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.category.deleteMany({ where: { id: categoryId } });
    await prisma.warehouse.deleteMany({ where: { sellerId } });
    await prisma.seller.deleteMany({ where: { id: sellerId } });
    const accounts = [anna.accountId, ben.accountId, sellerAccountId];
    await prisma.account.updateMany({
      where: { id: { in: accounts } },
      data: { status: 'disabled' },
    });
  });

  interface Options {
    status?: 'confirmed' | 'packed' | 'picked_up' | 'cancelled';
    cod?: boolean;
    assignedTo?: string;
    commissionMinor?: bigint | null;
    authExpiresAt?: Date | null;
    authStatus?: 'authorized' | 'voided' | 'expired';
    capture?: { status: 'pending' | 'failed'; tryNo: number };
  }

  async function parcel(o: Options = {}) {
    const sessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-IT-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: randomUUID(),
        checkoutSessionId: sessionId,
        idempotencyKey: randomUUID(),
        paymentMethodType: o.cod ? 'cod' : 'card',
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        shippingAddress: {
          fullName: 'Jane Buyer',
          line1: '123 Secret Street',
          line2: null,
          city: 'San Francisco',
          state: 'CA',
          postalCode: '94105',
          phone: '+14155552671',
        },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'Shopnetic Retail',
            status: o.status ?? 'packed',
            packedAt: new Date(),
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: o.commissionMinor === undefined ? 200n : o.commissionMinor,
            lines: {
              create: {
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'Tee' },
                qty: 2,
                unitPriceMinor: 999n,
                lineTotalMinor: 1998n,
                taxMinor: 206n,
              },
            },
          },
        },
      },
      include: { subOrders: true },
    });
    const id = order.subOrders[0]?.id ?? '';
    orderIds.push(order.id);
    subIds.push(id);
    const code = generateParcelCode();
    await prisma.parcel.create({
      data: { subOrderId: id, parcelCode: code, assignedTo: o.assignedTo ?? null },
    });
    await prisma.stockReservation.create({
      data: { sessionId, stockId, offerId, qty: 2, status: 'committed', expiresAt: new Date() },
    });
    if (!o.cod) {
      await prisma.paymentAuthorization.create({
        data: {
          subOrderId: id,
          provider: 'fake',
          providerRef: `fake_auth_${id}`,
          amountMinor: 2704n,
          status: o.authStatus ?? 'authorized',
          authExpiresAt:
            o.authExpiresAt === undefined ? new Date(Date.now() + 86_400_000) : o.authExpiresAt,
        },
      });
    }
    if (o.capture) {
      await prisma.paymentCapture.create({
        data: {
          subOrderId: id,
          amountMinor: 2704n,
          idempotencyKey: `capture:${id}:${o.capture.tryNo}`,
          nextAttemptAt: new Date(Date.now() + 3_600_000),
          ...o.capture,
        },
      });
    }
    return { id, code };
  }

  /** The pool is shared with whatever else is in the database. */
  async function poolIds(): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.list(
        anna,
        deliveryListQuerySchema.parse({ view: 'pickup', limit: 50, cursor }),
      );
      ids.push(...page.data.map((p) => p.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    return ids;
  }
  const mine = (actor: Actor) =>
    service.list(actor, deliveryListQuerySchema.parse({ view: 'mine' }));
  const assigned = async (id: string) =>
    (await prisma.parcel.findUniqueOrThrow({ where: { subOrderId: id } })).assignedTo;

  it('the pool shows packed, untaken parcels that can be paid, and nothing else', async () => {
    const hour = 3_600_000;
    const shown = await Promise.all([
      parcel(),
      parcel({ cod: true }),
      parcel({ authExpiresAt: null }),
      parcel({ capture: { status: 'failed', tryNo: 2 } }),
    ]);
    const hidden = await Promise.all([
      parcel({ status: 'confirmed' }),
      parcel({ status: 'cancelled' }),
      parcel({ status: 'picked_up' }),
      parcel({ assignedTo: ben.accountId }),
      parcel({ commissionMinor: null }),
      parcel({ authExpiresAt: new Date(Date.now() - hour) }),
      parcel({ authStatus: 'expired' }),
      parcel({ authStatus: 'voided' }),
      parcel({ capture: { status: 'failed', tryNo: 3 } }),
    ]);
    const ids = await poolIds();
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of shown) expect(ids).toContain(p.id);
    for (const p of hidden) expect(ids).not.toContain(p.id);
    for (const p of hidden) {
      await expect(service.take(anna, p.id, meta)).rejects.toMatchObject({
        code: p === hidden[3] ? 'PARCEL_TAKEN' : 'PARCEL_NOT_FOUND',
      });
    }
  });

  it('no name, address, phone or parcel code before it is mine', async () => {
    const { id, code } = await parcel();
    const before = await service.get(anna, id);
    expect(deliveryParcelSchema.parse(before)).toEqual(before);
    expect(before).toMatchObject({
      shopName: 'Shopnetic Retail',
      toCity: 'San Francisco',
      toState: 'CA',
      itemCount: 2,
      mine: false,
      receiver: null,
      parcelCode: null,
      payment: 'ok',
      pickupPlaces: [
        { name: 'Austin store', line1: '1 Congress Ave', city: 'Austin', state: 'TX' },
      ],
    });
    const text = JSON.stringify(before);
    for (const secret of ['Jane', 'Secret', '94105', '+1415', code]) {
      expect(text).not.toContain(secret);
    }

    const taken = await service.take(anna, id, meta);
    expect(taken).toMatchObject({
      mine: true,
      parcelCode: null,
      receiver: { name: 'Jane Buyer', line1: '123 Secret Street', phone: '+14155552671' },
    });
    await expect(service.get(ben, id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
  });

  it('take: one of two wins, again is fine, audited', async () => {
    const { id } = await parcel();
    const results = await Promise.allSettled([
      service.take(anna, id, meta),
      service.take(ben, id, meta),
    ]);
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    expect(won).toHaveLength(1);
    expect(lost[0]?.reason).toMatchObject({ code: 'PARCEL_TAKEN', status: 409 });
    const winner = (await assigned(id)) === anna.accountId ? anna : ben;
    expect((await service.take(winner, id, meta)).mine).toBe(true);
    const audits = await prisma.auditEvent.findMany({
      where: { targetId: id, action: 'orders.parcel_taken' },
    });
    expect(audits).toHaveLength(1);
    expect((await mine(winner)).data.map((p) => p.id)).toContain(id);
    expect(await poolIds()).not.toContain(id);
  });

  it('release: back to the pool; not for others, not while the bank is asked, not after pickup', async () => {
    const a = await parcel({ assignedTo: anna.accountId });
    await expect(service.release(ben, a.id, meta)).rejects.toMatchObject({
      code: 'PARCEL_NOT_FOUND',
    });
    await service.release(anna, a.id, meta);
    expect(await assigned(a.id)).toBeNull();
    expect(await poolIds()).toContain(a.id);

    const b = await parcel({
      assignedTo: anna.accountId,
      capture: { status: 'pending', tryNo: 1 },
    });
    await expect(service.release(anna, b.id, meta)).rejects.toMatchObject({
      code: 'PAYMENT_PENDING',
    });
    const c = await parcel({ assignedTo: anna.accountId, status: 'picked_up' });
    await expect(service.release(anna, c.id, meta)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('pickup: wrong code 422, not mine 404, declined 402, third decline final', async () => {
    const { id, code } = await parcel({ assignedTo: anna.accountId });
    const wrong = code === 'P-22222' ? 'P-33333' : 'P-22222';
    const call = vi.spyOn(provider, 'capture');
    await expect(service.pickup(anna, id, wrong)).rejects.toMatchObject({
      code: 'CODE_INVALID',
      status: 422,
    });
    await expect(service.pickup(ben, id, code)).rejects.toMatchObject({
      code: 'PARCEL_NOT_FOUND',
    });
    expect(call).not.toHaveBeenCalled();
    for (const final of [false, false]) {
      await expect(service.pickup(anna, id, code)).rejects.toMatchObject({
        code: 'CAPTURE_FAILED',
        status: 402,
        extra: { final },
      });
      expect((await service.get(anna, id)).payment).toBe('declined');
    }
    await expect(service.pickup(anna, id, code)).rejects.toMatchObject({
      extra: { final: true },
    });
    await expect(service.get(anna, id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
    expect((await mine(anna)).data.map((p) => p.id)).not.toContain(id);
    expect(await poolIds()).not.toContain(id);
  });

  it('pickup: no answer is "checking" and stays with me', async () => {
    const { id, code } = await parcel({ assignedTo: anna.accountId });
    provider.answer = 'hang';
    expect(await service.pickup(anna, id, code)).toMatchObject({
      status: 'packed',
      payment: 'checking',
      mine: true,
    });
    provider.answer = 'declined';
    await expect(service.pickup(anna, id, code)).rejects.toMatchObject({
      code: 'PAYMENT_PENDING',
    });
  });

  it('pickup: cash on delivery shows the code afterwards', async () => {
    const { id, code } = await parcel({ cod: true, assignedTo: anna.accountId });
    expect(await service.pickup(anna, id, code)).toMatchObject({
      status: 'picked_up',
      parcelCode: code,
      paymentMethodType: 'cod',
    });
    expect((await mine(anna)).data.find((p) => p.id === id)?.receiver?.name).toBe('Jane Buyer');
  });

  it('a parcel cancelled by the seller after it was taken is gone', async () => {
    const { id, code } = await parcel({ assignedTo: anna.accountId, status: 'cancelled' });
    await expect(service.get(anna, id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
    await expect(service.pickup(anna, id, code)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('pages without gaps or repeats', async () => {
    const own = await staff('carl');
    const made = await Promise.all([1, 2, 3].map(() => parcel({ assignedTo: own.accountId })));
    const first = await service.list(
      own,
      deliveryListQuerySchema.parse({ view: 'mine', limit: 2 }),
    );
    expect(first.counts.mine).toBe(3);
    const second = await service.list(
      own,
      deliveryListQuerySchema.parse({ view: 'mine', limit: 2, cursor: first.nextCursor }),
    );
    expect(second.nextCursor).toBeNull();
    expect([...first.data, ...second.data].map((p) => p.id).sort()).toEqual(
      made.map((p) => p.id).sort(),
    );
  });
});
