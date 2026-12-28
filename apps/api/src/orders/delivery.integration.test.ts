import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { Permission, type Actor } from '@shopnetic/auth';
import { FakePaymentProvider, type OperationResult } from '@shopnetic/payments';
import {
  adminOrderDetailSchema,
  adminOrderListQuerySchema,
  adminParcelListQuerySchema,
  adminParcelSchema,
  deliveryListQuerySchema,
  deliveryParcelSchema,
} from '@shopnetic/contracts';
import { AuditService } from '../audit/audit.service.js';
import { BuyboxService } from '../inventory/buybox.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ApiEnv } from '../config/env.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import { AdminDeliveriesService } from './admin-deliveries.service.js';
import { AdminOrdersService } from './admin-orders.service.js';
import { DeliveryCodeService } from './delivery-code.service.js';
import { OrdersService } from './orders.service.js';
import { DeliveryService } from './delivery.service.js';
import { cancelOldOrders } from './old-orders.js';
import { generateParcelCode } from './parcel-code.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};

/** Never succeeds: a successful capture would leave ledger rows that cannot be deleted. */
class DecliningProvider extends FakePaymentProvider {
  answer: 'declined' | 'hang' = 'declined';
  // Refused, so that no ledger row is written here either.
  override async refund(): Promise<OperationResult> {
    return { status: 'failed', code: 'card_closed' };
  }
  override async capture(): Promise<OperationResult> {
    if (this.answer === 'hang') throw new Error('no answer');
    return { status: 'failed', code: 'card_declined' };
  }
}

describe.skipIf(!hasDb)('Delivery (integration)', () => {
  let prisma: PrismaClient;
  let provider: DecliningProvider;
  let service: DeliveryService;
  let admin: AdminDeliveriesService;
  let orders: OrdersService;
  let codes: DeliveryCodeService;
  let adminOrders: AdminOrdersService;
  let payments: PaymentOperationsService;
  let stockService: StockService;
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
    payments = new PaymentOperationsService(pr, provider);
    codes = new DeliveryCodeService(pr, new SecretBoxService({ NODE_ENV: 'test' } as ApiEnv));
    service = new DeliveryService(pr, payments, codes);
    admin = new AdminDeliveriesService(pr, payments);
    const audit = new AuditService(pr);
    stockService = new StockService(pr, audit, new BuyboxService(pr));
    orders = new OrdersService(pr, codes, payments, stockService);
    adminOrders = new AdminOrdersService(pr, payments, stockService);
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
    await prisma.paymentRefund.deleteMany({ where: { subOrderId: { in: subIds } } });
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
    accountId?: string;
    cod?: boolean;
    assignedTo?: string;
    commissionMinor?: bigint | null;
    authExpiresAt?: Date | null;
    authStatus?: 'authorized' | 'voided' | 'expired';
    capture?: { status: 'pending' | 'failed' | 'succeeded'; tryNo: number };
  }

  async function parcel(o: Options = {}) {
    const sessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-IT-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: o.accountId ?? randomUUID(),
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
      include: { subOrders: { include: { lines: true } } },
    });
    const id = order.subOrders[0]?.id ?? '';
    orderIds.push(order.id);
    subIds.push(id);
    const code = generateParcelCode();
    const lineId = order.subOrders[0]?.lines[0]?.id ?? '';
    // The box gets the id of its part, so the tests need only one id.
    await prisma.parcel.create({
      data: {
        id,
        subOrderId: id,
        status: o.status === 'confirmed' ? 'waiting' : (o.status ?? 'packed'),
        packedAt: new Date(),
        parcelCode: code,
        assignedTo: o.assignedTo ?? null,
        lines: { create: { orderLineId: lineId, qty: 2, stockId } },
      },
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
          providerRef: `fake_cap_${id}`,
          ...o.capture,
        },
      });
    }
    return { id, code, orderNumber: order.orderNumber, accountId: order.accountId };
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
    (await prisma.parcel.findUniqueOrThrow({ where: { id } })).assignedTo;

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

  it('an order that waits for the payment check is not in the pool (plan/55 FR-T7)', async () => {
    const p = await parcel();
    const box = await prisma.parcel.findUniqueOrThrow({
      where: { id: p.id },
      select: { subOrder: { select: { orderId: true } } },
    });
    const where = { id: box.subOrder.orderId };
    await prisma.order.update({ where, data: { heldAt: new Date() } });
    expect(await poolIds()).not.toContain(p.id);
    await expect(service.take(anna, p.id, meta)).rejects.toMatchObject({
      code: 'PARCEL_NOT_FOUND',
    });
    await prisma.order.update({ where, data: { holdReleasedAt: new Date() } });
    expect(await poolIds()).toContain(p.id);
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

  describe('at the door', () => {
    const carried = (o: Options = {}) =>
      parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        authStatus: 'authorized',
        ...(o.cod ? {} : { capture: { status: 'succeeded', tryNo: 1 } }),
        ...o,
      });
    const row = (id: string) =>
      prisma.subOrder.findUniqueOrThrow({
        where: { id },
        include: { order: true, parcels: { include: { attempts: true } } },
      });
    const refunds = (id: string) => prisma.paymentRefund.findMany({ where: { subOrderId: id } });
    const buyerCode = async (p: { accountId: string; orderNumber: string }) =>
      (await orders.getMyOrderByNumber(p.accountId, p.orderNumber)).subOrders[0]?.deliveryCode;
    const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');
    const fail = (
      id: string,
      attemptNo: number,
      reason: 'nobody_home' | 'refused' | 'wrong_address' | 'damaged' | 'unsafe' = 'nobody_home',
      actor = anna,
    ) => service.attemptFailed(actor, id, { attemptNo, reason }, meta);
    const hoursAgo = (id: string, hours: number) =>
      prisma.deliveryAttempt.updateMany({
        where: { parcel: { subOrderId: id } },
        data: { createdAt: new Date(Date.now() - hours * 3_600_000) },
      });

    it('the code: one for two requests, encrypted, only for the buyer, only while on the way', async () => {
      const p = await carried();
      const [a, b] = await Promise.all([buyerCode(p), buyerCode(p)]);
      expect(a).toMatch(/^\d{6}$/);
      expect(b).toBe(a);
      const saved = (await row(p.id)).parcels[0];
      expect(saved?.codeHash).toBeNull();
      expect(saved?.codeEncrypted).not.toContain(a);
      for (const text of [
        JSON.stringify(await service.get(anna, p.id)),
        JSON.stringify(await admin.get(p.id)),
      ]) {
        expect(text).not.toContain(a);
      }
      await expect(orders.getMyOrderByNumber(randomUUID(), p.orderNumber)).rejects.toMatchObject({
        status: 404,
      });
      const packed = await parcel();
      expect(await buyerCode(packed)).toBeNull();
      const cod = await carried({ cod: true });
      expect(await buyerCode(cod)).toBeNull();
    });

    it('deliver with the code; asked again it is fine; nobody else can', async () => {
      const p = await carried();
      const code = (await buyerCode(p)) ?? '';
      await expect(
        service.deliver(ben, p.id, { receivedBy: 'Jane', code }, meta),
      ).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
      await service.deliver(anna, p.id, { receivedBy: 'Jane', code }, meta);
      await service.deliver(anna, p.id, { receivedBy: 'Jane', code }, meta);
      const after = await row(p.id);
      expect(after).toMatchObject({ status: 'delivered', order: { status: 'delivered' } });
      expect(after.deliveredAt).not.toBeNull();
      expect(after.parcels[0]).toMatchObject({
        receivedBy: 'Jane',
        proofType: 'code',
        flaggedAt: null,
        codeEncrypted: null,
      });
      expect(after.parcels[0]?.attempts).toHaveLength(1);
      expect(await buyerCode(p)).toBeNull();
      await expect(service.get(anna, p.id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
      await expect(fail(p.id, 2)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      const events = await prisma.orderOutbox.findMany({ where: { aggregateId: p.id } });
      expect(events.map((e) => e.eventType)).toEqual(['suborder.delivered']);
    });

    it('a code nobody has seen is never right', async () => {
      const p = await carried();
      await expect(
        service.deliver(anna, p.id, { receivedBy: 'Jane', code: '000000' }, meta),
      ).rejects.toMatchObject({ code: 'CODE_INVALID', status: 422 });
    });

    it('five wrong codes lock it, also at the same time; the right one no longer works; a reason does', async () => {
      const p = await carried();
      const code = (await buyerCode(p)) ?? '';
      const bad = { receivedBy: 'Jane', code: wrongOf(code) };
      const results = await Promise.allSettled(
        [1, 2, 3, 4, 5, 6].map(() => service.deliver(anna, p.id, bad, meta)),
      );
      const reasons = results.map((r) => (r.status === 'rejected' ? r.reason.code : 'ok'));
      expect(reasons.filter((c) => c === 'CODE_INVALID')).toHaveLength(4);
      expect(reasons.filter((c) => c === 'CODE_LOCKED')).toHaveLength(2);
      await expect(
        service.deliver(anna, p.id, { receivedBy: 'Jane', code }, meta),
      ).rejects.toMatchObject({ code: 'CODE_LOCKED', status: 422 });
      await service.deliver(
        anna,
        p.id,
        { receivedBy: 'Neighbour', withoutCodeReason: 'Phone was off' },
        meta,
      );
      const after = await row(p.id);
      expect(after.parcels[0]).toMatchObject({
        proofType: 'override',
        withoutCodeReason: 'Phone was off',
        receivedBy: 'Neighbour',
      });
      expect(after.parcels[0]?.flaggedAt).not.toBeNull();
      const list = await admin.list(adminParcelListQuerySchema.parse({ view: 'attention' }));
      const shown = list.data.find((x) => x.id === p.id);
      expect(shown).toMatchObject({ status: 'delivered', withoutCodeReason: 'Phone was off' });
      expect(adminParcelSchema.strict().parse(shown)).toEqual(shown);
    });

    it('a failed visit gives the next one new tries', async () => {
      const p = await carried();
      const code = (await buyerCode(p)) ?? '';
      const bad = { receivedBy: 'Jane', code: wrongOf(code) };
      for (let i = 0; i < 5; i++) {
        await expect(service.deliver(anna, p.id, bad, meta)).rejects.toMatchObject({ status: 422 });
      }
      await fail(p.id, 1);
      await service.deliver(anna, p.id, { receivedBy: 'Jane', code }, meta);
      expect((await row(p.id)).status).toBe('delivered');
    });

    it('cash on delivery cannot be delivered without the cash', async () => {
      const p = await carried({ cod: true });
      await expect(
        service.deliver(anna, p.id, { receivedBy: 'J', withoutCodeReason: 'none' }, meta),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    });

    it('three failures, four hours apart, send it back with a full refund', async () => {
      const p = await carried();
      const first = await fail(p.id, 1);
      expect(first).toMatchObject({ status: 'picked_up', attempts: 1, mine: true });
      expect(deliveryParcelSchema.parse(first)).toEqual(first);
      // Sent twice: once.
      expect((await fail(p.id, 1)).attempts).toBe(1);
      await expect(fail(p.id, 2)).rejects.toMatchObject({ code: 'ATTEMPT_TOO_SOON', status: 409 });
      await hoursAgo(p.id, 3.9);
      await expect(fail(p.id, 2)).rejects.toMatchObject({ code: 'ATTEMPT_TOO_SOON' });
      await hoursAgo(p.id, 4.01);
      await expect(fail(p.id, 3)).rejects.toMatchObject({ code: 'CONFLICT' });
      expect((await fail(p.id, 2, 'unsafe')).attempts).toBe(2);
      expect(await refunds(p.id)).toEqual([]);
      await hoursAgo(p.id, 5);
      const back = await fail(p.id, 3);
      expect(back).toMatchObject({ status: 'returning', attempts: 3, receiver: null, mine: true });
      expect(back.pickupPlaces[0]?.name).toBe('Austin store');
      expect(await refunds(p.id)).toMatchObject([{ reason: 'full', amountMinor: 2704n }]);
      expect((await row(p.id)).order.status).toBe('shipped');
      const types = await prisma.orderEvent.findMany({
        where: { subOrderId: p.id, type: { in: ['attempt_failed', 'returning'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(types.map((e) => e.type)).toEqual([
        'attempt_failed',
        'attempt_failed',
        'attempt_failed',
        'returning',
      ]);
      expect(JSON.stringify(types)).not.toContain('note');
    });

    it.each([
      ['refused', 'buyer_refused', 2164n],
      ['wrong_address', 'full', 2704n],
      ['damaged', 'full', 2704n],
    ] as const)(
      '%s goes back at once, also right after another visit',
      async (reason, kind, sum) => {
        const p = await carried();
        await fail(p.id, 1);
        const after = await fail(p.id, 2, reason);
        expect(after.status).toBe('returning');
        expect(await refunds(p.id)).toMatchObject([{ reason: kind, amountMinor: sum }]);
        expect((await fail(p.id, 2, reason)).status).toBe('returning');
        expect(await refunds(p.id)).toHaveLength(1);
        await expect(
          service.deliver(anna, p.id, { receivedBy: 'J', withoutCodeReason: 'late' }, meta),
        ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      },
    );

    it('cash on delivery goes back without a refund', async () => {
      const p = await carried({ cod: true });
      expect((await fail(p.id, 1, 'refused')).status).toBe('returning');
      expect(await refunds(p.id)).toEqual([]);
    });

    it('if the refund cannot be written nothing is', async () => {
      const p = await carried({ capture: { status: 'failed', tryNo: 1 } });
      await expect(fail(p.id, 1, 'refused')).rejects.toMatchObject({ status: 409 });
      const after = await row(p.id);
      expect(after.status).toBe('picked_up');
      expect(after.parcels[0]?.attempts).toEqual([]);
    });

    it('delivered and refused at the same time: exactly one wins (10 rounds)', async () => {
      for (let i = 0; i < 10; i++) {
        const p = await carried();
        const code = (await buyerCode(p)) ?? '';
        const results = await Promise.allSettled([
          service.deliver(anna, p.id, { receivedBy: 'Jane', code }, meta),
          fail(p.id, 1, 'refused'),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const after = await row(p.id);
        expect(await refunds(p.id)).toHaveLength(after.status === 'returning' ? 1 : 0);
        expect(after.parcels[0]?.attempts).toHaveLength(1);
      }
    });

    it('two failures at the same time are one', async () => {
      const p = await carried();
      await Promise.all([fail(p.id, 1), fail(p.id, 1)]);
      expect((await row(p.id)).parcels[0]?.attempts).toHaveLength(1);
    });
  });

  describe('all parcels', () => {
    const boss = (): Actor => ({ accountId: ben.accountId, plane: 'staff', grants: [] });
    let carl: Actor;

    beforeAll(async () => {
      carl = await staff('dora');
      // The database may not be seeded.
      const role = await prisma.role.create({
        data: {
          key: stamp,
          name: stamp,
          permissions: {
            create: {
              permission: {
                connectOrCreate: {
                  where: { key: Permission.ORDER_DELIVER },
                  create: { key: Permission.ORDER_DELIVER },
                },
              },
            },
          },
        },
      });
      await prisma.grant.create({
        data: { accountId: carl.accountId, roleId: role.id, scopeType: 'global' },
      });
    });
    afterAll(async () => {
      await prisma.grant.deleteMany({ where: { accountId: carl.accountId } });
      await prisma.role.deleteMany({ where: { key: stamp } });
      await prisma.account.update({
        where: { id: carl.accountId },
        data: { status: 'disabled' },
      });
    });
    const give = (id: string, to: string | null, from: string | null) =>
      admin.reassign(boss(), id, { staffAccountId: to, expectedAssignedTo: from }, meta);

    it('lists only real delivery staff, shows no buyer name, address or phone', async () => {
      const ids = (await admin.staff()).map((s) => s.id);
      expect(ids).toContain(carl.accountId);
      expect(ids).not.toContain(anna.accountId);
      const { id, code } = await parcel({ assignedTo: anna.accountId });
      const text = JSON.stringify(await admin.get(id));
      for (const secret of ['Jane', 'Secret', '94105', '+1415', code]) {
        expect(text).not.toContain(secret);
      }
    });

    it('moves a parcel; the old holder loses it, audited once', async () => {
      const { id } = await parcel({ status: 'picked_up', assignedTo: anna.accountId });
      expect(await give(id, carl.accountId, anna.accountId)).toMatchObject({
        assignedTo: { id: carl.accountId },
      });
      await give(id, carl.accountId, anna.accountId);
      await expect(service.get(anna, id)).rejects.toMatchObject({ code: 'PARCEL_NOT_FOUND' });
      expect((await service.get(carl, id)).mine).toBe(true);
      expect(
        await prisma.auditEvent.count({
          where: { targetId: id, action: 'orders.parcel_reassigned' },
        }),
      ).toBe(1);
      await expect(give(id, null, carl.accountId)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
    });

    it('back to the list before pickup', async () => {
      const { id } = await parcel({ assignedTo: anna.accountId });
      expect((await give(id, null, anna.accountId)).assignedTo).toBeNull();
      expect(await poolIds()).toContain(id);
    });

    it('refuses: changed meanwhile, not delivery staff, finished, bank is asked, payment dead', async () => {
      const a = await parcel({ assignedTo: anna.accountId });
      await expect(give(a.id, carl.accountId, null)).rejects.toMatchObject({ code: 'CONFLICT' });
      await expect(give(a.id, ben.accountId, anna.accountId)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      const b = await parcel({ status: 'cancelled', assignedTo: anna.accountId });
      await expect(give(b.id, carl.accountId, anna.accountId)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      const c = await parcel({
        assignedTo: anna.accountId,
        capture: { status: 'pending', tryNo: 1 },
      });
      await expect(give(c.id, carl.accountId, anna.accountId)).rejects.toMatchObject({
        code: 'PAYMENT_PENDING',
      });
      const d = await parcel({ capture: { status: 'failed', tryNo: 3 } });
      await expect(give(d.id, carl.accountId, null)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      await expect(give(randomUUID(), carl.accountId, null)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('a refused refund needs attention and can be asked again; others cannot', async () => {
      const { id } = await parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        capture: { status: 'succeeded', tryNo: 1 },
      });
      await expect(admin.retryRefund(boss(), id, meta)).rejects.toMatchObject({ status: 404 });
      await service.attemptFailed(anna, id, { attemptNo: 1, reason: 'refused' }, meta);
      await vi.waitFor(async () => {
        expect((await admin.get(id)).refund).toEqual({ status: 'failed', amountMinor: 2164 });
      });
      const list = await admin.list(adminParcelListQuerySchema.parse({ view: 'attention' }));
      expect(list.data.map((x) => x.id)).toContain(id);
      const call = vi.spyOn(provider, 'refund');
      expect((await admin.retryRefund(boss(), id, meta)).refund?.status).toBe('failed');
      expect(call).toHaveBeenCalledWith(
        expect.objectContaining({ amountMinor: 2164n, idempotencyKey: `refund:${id}:2` }),
      );
    });
  });

  describe('admin orders (OL-7a)', () => {
    const boss = (): Actor => ({ accountId: ben.accountId, plane: 'staff', grants: [] });
    let buyerId: string;
    const orderOf = async (subId: string) =>
      (await prisma.subOrder.findUniqueOrThrow({ where: { id: subId } })).orderId;
    const onHand = async () =>
      (await prisma.stock.findUniqueOrThrow({ where: { id: stockId } })).onHand;
    const outbox = (subId: string) =>
      prisma.orderOutbox.findMany({ where: { aggregateId: subId }, orderBy: { id: 'asc' } });
    const attentionIds = async (): Promise<string[]> => {
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await admin.list(
          adminParcelListQuerySchema.parse({ view: 'attention', limit: 50, cursor }),
        );
        ids.push(...page.data.map((p) => p.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
      return ids;
    };

    beforeAll(async () => {
      buyerId = (
        await prisma.account.create({
          data: { email: `${stamp}-buyer@shopnetic.test`, plane: 'marketplace', status: 'active' },
        })
      ).id;
    });
    afterAll(async () => {
      await prisma.account.update({ where: { id: buyerId }, data: { status: 'disabled' } });
    });

    it('finds an order by a part of its number or the buyer email, and shows the buyer', async () => {
      const p = await parcel({ accountId: buyerId });
      const orderId = await orderOf(p.id);
      const byNumber = await adminOrders.list(
        adminOrderListQuerySchema.parse({ q: p.orderNumber.slice(-6).toLowerCase() }),
      );
      expect(byNumber.data.map((o) => o.id)).toContain(orderId);
      const byEmail = await adminOrders.list(
        adminOrderListQuerySchema.parse({ q: `${stamp}-BUYER`, limit: 50 }),
      );
      expect(byEmail.data.find((o) => o.id === orderId)).toMatchObject({
        buyerName: 'Jane Buyer',
        buyerEmail: `${stamp}-buyer@shopnetic.test`,
        city: 'San Francisco',
        parcelCount: 1,
      });
      const other = await adminOrders.list(
        adminOrderListQuerySchema.parse({ q: `${stamp}-buyer`, status: 'cancelled' }),
      );
      expect(other.data.map((o) => o.id)).not.toContain(orderId);
      // A wildcard is a plain character.
      expect((await adminOrders.list(adminOrderListQuerySchema.parse({ q: '%' }))).data).toEqual(
        [],
      );
      const detail = await adminOrders.get(orderId);
      expect(adminOrderDetailSchema.parse(detail)).toEqual(detail);
      expect(detail.buyer.email).toBe(`${stamp}-buyer@shopnetic.test`);
      expect(detail.shippingAddress?.phone).toBe('+14155552671');
      expect(detail.parcels[0]).toMatchObject({ canCancel: true, canSendBack: false });
      await expect(adminOrders.get(randomUUID())).rejects.toMatchObject({ status: 404 });
    });

    it('cancels before pickup: hold given back, stock back, the note only for staff', async () => {
      const p = await parcel({ assignedTo: anna.accountId });
      const orderId = await orderOf(p.id);
      const before = await onHand();
      const [first] = (await adminOrders.get(orderId)).parcels;
      const body = {
        expectedUpdatedAt: first?.updatedAt ?? '',
        reason: 'buyer_request',
        note: 'Buyer called support',
      } as const;
      const after = await adminOrders.cancel(boss(), p.id, body, meta);
      expect(after.parcels[0]).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'staff',
        cancelReason: 'buyer_request',
        cancelNote: null,
        canCancel: false,
      });
      expect(after.status).toBe('cancelled');
      expect(await onHand()).toBe(before + 2);
      await vi.waitFor(async () => {
        const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
          where: { subOrderId: p.id },
        });
        expect(auth.status).toBe('voided');
      });
      expect(JSON.stringify(await outbox(p.id))).not.toContain('Buyer called');
      expect(after.events.find((e) => e.type === 'cancelled')).toMatchObject({
        actorType: 'staff',
        actorEmail: `${stamp}-ben@shopnetic.test`,
        payload: { reason: 'buyer_request', note: 'Buyer called support' },
      });
      // Sent again with the old version: refused, nothing twice.
      await expect(adminOrders.cancel(boss(), p.id, body, meta)).rejects.toMatchObject({
        code: 'CONFLICT',
        status: 409,
      });
      expect(await onHand()).toBe(before + 2);
      expect(await service.list(anna, deliveryListQuerySchema.parse({ view: 'mine' }))).not.toEqual(
        expect.objectContaining({ data: [expect.objectContaining({ id: p.id })] }),
      );
    });

    it('does not cancel after pickup or while the bank is asked', async () => {
      const picked = await parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        capture: { status: 'succeeded', tryNo: 1 },
      });
      const pickedRow = (await adminOrders.get(await orderOf(picked.id))).parcels[0];
      expect(pickedRow).toMatchObject({ canCancel: false, canSendBack: true });
      await expect(
        adminOrders.cancel(
          boss(),
          picked.id,
          { expectedUpdatedAt: pickedRow?.updatedAt ?? '', reason: 'other', note: 'Too late' },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
      const asked = await parcel({
        assignedTo: anna.accountId,
        capture: { status: 'pending', tryNo: 1 },
      });
      const askedRow = (await adminOrders.get(await orderOf(asked.id))).parcels[0];
      expect(askedRow).toMatchObject({ payment: 'checking', canCancel: false });
      await expect(
        adminOrders.cancel(
          boss(),
          asked.id,
          { expectedUpdatedAt: askedRow?.updatedAt ?? '', reason: 'other', note: 'Bank asked' },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'PAYMENT_PENDING', status: 409 });
      expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: asked.id } })).status).toBe(
        'packed',
      );
    });

    it('sends back after pickup: going back, full refund, stays with the staff member', async () => {
      const p = await parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        capture: { status: 'succeeded', tryNo: 1 },
      });
      const orderId = await orderOf(p.id);
      const [row] = (await adminOrders.get(orderId)).parcels;
      const body = {
        expectedUpdatedAt: row?.updatedAt ?? '',
        reason: 'damaged',
        note: 'Box crushed at the depot',
      } as const;
      const after = await adminOrders.sendBack(boss(), p.id, body, meta);
      expect(after.parcels[0]).toMatchObject({ status: 'returning', canSendBack: false });
      expect(await prisma.paymentRefund.findMany({ where: { subOrderId: p.id } })).toMatchObject([
        { reason: 'full', amountMinor: 2704n },
      ]);
      expect((await service.get(anna, p.id)).status).toBe('returning');
      const events = await outbox(p.id);
      // The refund writes its own events after this one.
      expect(events.find((e) => e.eventType === 'suborder.returning')?.payload).toMatchObject({
        sentBackReason: 'damaged',
      });
      expect(JSON.stringify(events)).not.toContain('crushed');
      await expect(adminOrders.sendBack(boss(), p.id, body, meta)).rejects.toMatchObject({
        code: 'CONFLICT',
      });
      expect(await prisma.paymentRefund.count({ where: { subOrderId: p.id } })).toBe(1);

      const packed = await parcel();
      const packedRow = (await adminOrders.get(await orderOf(packed.id))).parcels[0];
      await expect(
        adminOrders.sendBack(
          boss(),
          packed.id,
          { expectedUpdatedAt: packedRow?.updatedAt ?? '', reason: 'other', note: 'Not yet' },
          meta,
        ),
      ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

      const cod = await parcel({ status: 'picked_up', assignedTo: anna.accountId, cod: true });
      const codRow = (await adminOrders.get(await orderOf(cod.id))).parcels[0];
      await adminOrders.sendBack(
        boss(),
        cod.id,
        { expectedUpdatedAt: codRow?.updatedAt ?? '', reason: 'wrong_item', note: 'Wrong item' },
        meta,
      );
      expect(await prisma.paymentRefund.count({ where: { subOrderId: cod.id } })).toBe(0);
      expect(await prisma.codUnpaid.count({ where: { subOrderId: cod.id } })).toBe(0);
    });

    it('a checked flag leaves "Needs attention", once and audited; an unflagged parcel cannot be checked', async () => {
      const p = await parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        capture: { status: 'succeeded', tryNo: 1 },
      });
      await service.deliver(
        anna,
        p.id,
        { receivedBy: 'Jane', withoutCodeReason: 'phone dead' },
        meta,
      );
      expect(await attentionIds()).toContain(p.id);
      const checked = await admin.checkFlag(boss(), p.id, meta);
      expect(adminParcelSchema.parse(checked)).toEqual(checked);
      expect(checked.flagCheckedAt).not.toBeNull();
      expect((await admin.checkFlag(boss(), p.id, meta)).flagCheckedAt).toBe(checked.flagCheckedAt);
      expect(
        await prisma.auditEvent.count({
          where: { targetId: p.id, action: 'orders.parcel_flag_checked' },
        }),
      ).toBe(1);
      expect(await attentionIds()).not.toContain(p.id);
      const plain = await parcel();
      await expect(admin.checkFlag(boss(), plain.id, meta)).rejects.toMatchObject({
        code: 'INVALID_TRANSITION',
      });
      await expect(admin.checkFlag(boss(), randomUUID(), meta)).rejects.toMatchObject({
        status: 404,
      });
    });

    const versionOf = async (subId: string) =>
      (await prisma.subOrder.findUniqueOrThrow({ where: { id: subId } })).updatedAt.toISOString();

    it('out of stock and damaged keep the stock; cash on delivery has no hold to give back', async () => {
      for (const reason of ['out_of_stock', 'damaged'] as const) {
        const p = await parcel();
        const before = await onHand();
        const after = await adminOrders.cancel(
          boss(),
          p.id,
          { expectedUpdatedAt: await versionOf(p.id), reason, note: 'Nothing left' },
          meta,
        );
        expect(after.parcels[0]?.status).toBe('cancelled');
        expect(await onHand()).toBe(before);
      }
      const cod = await parcel({ cod: true });
      const before = await onHand();
      const after = await adminOrders.cancel(
        boss(),
        cod.id,
        { expectedUpdatedAt: await versionOf(cod.id), reason: 'buyer_request', note: 'Called' },
        meta,
      );
      expect(after.parcels[0]?.status).toBe('cancelled');
      expect(await onHand()).toBe(before + 2);
      expect(await prisma.paymentAuthorization.count({ where: { subOrderId: cod.id } })).toBe(0);
    });

    it('two admins cancel at once: one wins, the stock comes back once (10 rounds)', async () => {
      for (let i = 0; i < 10; i++) {
        const p = await parcel();
        const before = await onHand();
        const body = {
          expectedUpdatedAt: await versionOf(p.id),
          reason: 'other',
          note: 'Same time',
        } as const;
        const results = await Promise.allSettled([
          adminOrders.cancel(boss(), p.id, body, meta),
          adminOrders.cancel(anna, p.id, body, meta),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(results.find((r) => r.status === 'rejected')).toMatchObject({
          reason: { code: 'CONFLICT' },
        });
        expect(await onHand()).toBe(before + 2);
      }
    });

    it('cancel and pickup at once: exactly one wins (10 rounds)', async () => {
      for (let i = 0; i < 10; i++) {
        const p = await parcel({ cod: true, assignedTo: anna.accountId });
        const results = await Promise.allSettled([
          adminOrders.cancel(
            boss(),
            p.id,
            { expectedUpdatedAt: await versionOf(p.id), reason: 'other', note: 'Race' },
            meta,
          ),
          service.pickup(anna, p.id, p.code),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const status = (await prisma.subOrder.findUniqueOrThrow({ where: { id: p.id } })).status;
        expect(status).toBe(results[0].status === 'fulfilled' ? 'cancelled' : 'picked_up');
      }
    });

    it('send back and delivery at once: exactly one wins, one refund at most (10 rounds)', async () => {
      for (let i = 0; i < 10; i++) {
        const p = await parcel({
          status: 'picked_up',
          assignedTo: anna.accountId,
          capture: { status: 'succeeded', tryNo: 1 },
        });
        const results = await Promise.allSettled([
          adminOrders.sendBack(
            boss(),
            p.id,
            { expectedUpdatedAt: await versionOf(p.id), reason: 'damaged', note: 'Race' },
            meta,
          ),
          service.deliver(anna, p.id, { receivedBy: 'Jane', withoutCodeReason: 'phone off' }, meta),
        ]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        const status = (await prisma.subOrder.findUniqueOrThrow({ where: { id: p.id } })).status;
        const refunds = await prisma.paymentRefund.count({ where: { subOrderId: p.id } });
        expect([status, refunds]).toEqual(
          results[0].status === 'fulfilled' ? ['returning', 1] : ['delivered', 0],
        );
      }
    });

    it('checking a flag keeps a parcel in "Needs attention" while its refund is declined', async () => {
      const p = await parcel({
        status: 'picked_up',
        assignedTo: anna.accountId,
        capture: { status: 'succeeded', tryNo: 1 },
      });
      await service.deliver(
        anna,
        p.id,
        { receivedBy: 'Jane', withoutCodeReason: 'no phone' },
        meta,
      );
      await prisma.paymentRefund.create({
        data: {
          subOrderId: p.id,
          amountMinor: 2704n,
          reason: 'full',
          status: 'failed',
          idempotencyKey: `refund:${p.id}:1`,
          nextAttemptAt: new Date(),
        },
      });
      await admin.checkFlag(boss(), p.id, meta);
      expect(await attentionIds()).toContain(p.id);
    });

    it('the old-orders script cancels only open parcels without commission, without emails', async () => {
      const old = await parcel({ status: 'confirmed', commissionMinor: null });
      const done = await parcel({ status: 'cancelled', commissionMinor: null });
      const current = await parcel();
      const only = [old.id, done.id, current.id];
      const deps = { prisma: prisma as PrismaService, payments, stock: stockService };
      const dry = await cancelOldOrders(deps, { apply: false, only });
      expect(dry.found.map((f) => f.id)).toEqual([old.id]);
      expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: old.id } })).status).toBe(
        'confirmed',
      );
      const before = await onHand();
      const run = await cancelOldOrders(deps, { apply: true, only });
      expect(run).toMatchObject({ cancelled: [old.id], skipped: [] });
      expect(await prisma.subOrder.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({
        status: 'cancelled',
        cancelledBy: 'system',
      });
      expect(await onHand()).toBe(before + 2);
      // The hold being given back has its own event, which sends no email.
      expect((await outbox(old.id)).map((o) => o.eventType)).not.toContain('suborder.cancelled');
      expect((await cancelOldOrders(deps, { apply: true, only })).found).toEqual([]);
    });

    it('the old-orders script: a hold that ran out, a taken parcel, two runs at once', async () => {
      const ranOut = await parcel({
        status: 'packed',
        commissionMinor: null,
        authExpiresAt: new Date(Date.now() - 3_600_000),
      });
      const taken = await parcel({ commissionMinor: null, assignedTo: anna.accountId });
      const only = [ranOut.id, taken.id];
      const deps = { prisma: prisma as PrismaService, payments, stock: stockService };
      const call = vi.spyOn(provider, 'void');
      const [first, second] = await Promise.all([
        cancelOldOrders(deps, { apply: true, only }),
        cancelOldOrders(deps, { apply: true, only }),
      ]);
      // Each parcel is cancelled by one run; the other run skips it.
      expect([...first.cancelled, ...second.cancelled].sort()).toEqual([...only].sort());
      expect(first.skipped.length + second.skipped.length).toBe(2);
      const auth = await prisma.paymentAuthorization.findUniqueOrThrow({
        where: { subOrderId: ranOut.id },
      });
      expect(auth.status).toBe('expired');
      // The run-out hold needs no bank call; the other hold is given back once.
      expect(call).toHaveBeenCalledTimes(1);
      expect(
        (await prisma.paymentAuthorization.findUniqueOrThrow({ where: { subOrderId: taken.id } }))
          .status,
      ).toBe('voided');
      call.mockRestore();
    });

    it('waiting_pickup sorts by authExpiresAt ascending (nulls last, then id) with keyset cursor', async () => {
      const pLater = await parcel({ accountId: buyerId, status: 'packed' });
      const pEarlier = await parcel({ accountId: buyerId, status: 'packed' });
      const pNull = await parcel({ accountId: buyerId, status: 'packed', cod: true });

      const tEarly = new Date(Date.now() + 2 * 3_600_000);
      const tLate = new Date(Date.now() + 20 * 3_600_000);
      await prisma.paymentAuthorization.update({
        where: { subOrderId: pEarlier.id },
        data: { authExpiresAt: tEarly },
      });
      await prisma.paymentAuthorization.update({
        where: { subOrderId: pLater.id },
        data: { authExpiresAt: tLate },
      });

      const collected: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await admin.list(
          adminParcelListQuerySchema.parse({ view: 'waiting_pickup', limit: 2, cursor }),
        );
        collected.push(...page.data.map((x) => x.id));
        cursor = page.nextCursor ?? undefined;
      } while (cursor);

      const idxEarly = collected.indexOf(pEarlier.id);
      const idxLate = collected.indexOf(pLater.id);
      const idxNull = collected.indexOf(pNull.id);
      expect(idxEarly).toBeGreaterThanOrEqual(0);
      expect(idxLate).toBeGreaterThan(idxEarly);
      expect(idxNull).toBeGreaterThan(idxLate);
    });
  });
});
