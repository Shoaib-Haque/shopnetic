import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import {
  FakePaymentProvider,
  accountBalance,
  creditWalletForRefund,
  reserveParcelWallet,
  walletBalance,
} from '@shopnetic/payments';
import { sweepDisputeSla } from './dispute-sla-sweeper.js';
import { sweepEscrowRelease } from './escrow-release-sweeper.js';
import { createNoticeReader } from './notice-reader.js';
import { sendOverdueDailyMail, sweepOrderDeadlines } from './order-deadline-sweeper.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('Order Deadline & Escrow Release Sweepers (integration)', () => {
  let prisma: PrismaClient;
  let sellerAccountId: string;
  let sellerId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;
  let stockId: string;

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const provider = new FakePaymentProvider();

  beforeAll(async () => {
    prisma = getPrismaClient();
    const stamp = randomUUID().slice(0, 8);

    const cat = await prisma.category.create({
      data: { slug: `cat-${stamp}`, nameI18n: { en: `Cat ${stamp}` } },
    });
    const prod = await prisma.product.create({
      data: {
        titleI18n: { en: 'Sweeper Tee' },
        slug: `prod-${stamp}`,
        currency: 'USD',
        status: 'active',
        categoryId: cat.id,
      },
    });
    productId = prod.id;
    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `SKU-${stamp}`,
        comboSignature: `COMBO-${stamp}`,
        status: 'active',
      },
    });
    variantId = variant.id;

    const sellerAcc = await prisma.account.create({
      data: {
        email: `seller-${stamp}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    sellerAccountId = sellerAcc.id;
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAccountId,
        legalName: 'Acme LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'Acme Shop', slug: `shop-${stamp}` } },
      },
    });
    sellerId = seller.id;

    const wh = await prisma.warehouse.create({
      data: {
        sellerId,
        name: 'Main',
        isDefault: true,
        address: {
          line1: '1 Main',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
      },
    });
    const offer = await prisma.offer.create({
      data: {
        sellerId,
        variantId,
        priceMinor: 1999n,
        currency: 'USD',
        status: 'active',
      },
    });
    offerId = offer.id;
    const stock = await prisma.stock.create({
      data: { offerId, warehouseId: wh.id, onHand: 10 },
    });
    stockId = stock.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedParcel(opts: {
    status: 'confirmed' | 'packed' | 'picked_up' | 'delivered';
    boxes?: { status: 'waiting' | 'packed' | 'picked_up'; pickedUpAt?: Date; code?: string }[];
    placedAt: Date;
    shipBy?: Date;
    deliveredAt?: Date;
    cod?: boolean;
    authExpiresAt?: Date;
  }) {
    const sessionId = randomUUID();
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-SWP-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: randomUUID(),
        checkoutSessionId: sessionId,
        idempotencyKey: randomUUID(),
        paymentMethodType: opts.cod ? 'cod' : 'card',
        placedAt: opts.placedAt,
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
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
            sellerNameSnapshot: 'Acme Shop',
            status: opts.status,
            shipBy: opts.shipBy ?? null,
            deliveredAt: opts.deliveredAt ?? null,
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: 200n,
            lines: {
              create: {
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'Sweeper Tee' },
                qty: opts.boxes?.length ?? 1,
                unitPriceMinor: 1999n,
                lineTotalMinor: 1999n,
                taxMinor: 206n,
              },
            },
          },
        },
      },
      include: { subOrders: { include: { lines: true } } },
    });
    const subId = order.subOrders[0]?.id ?? '';
    const orderLineId = order.subOrders[0]?.lines[0]?.id ?? '';
    // In one transaction: the units of all boxes must add up when it ends.
    await prisma.$transaction(
      (opts.boxes ?? []).map((box, i) =>
        prisma.parcel.create({
          data: {
            subOrderId: subId,
            boxNo: i + 1,
            status: box.status,
            packBy: opts.shipBy ?? null,
            pickedUpAt: box.pickedUpAt ?? null,
            parcelCode: box.code ?? null,
            lines: { create: { orderLineId, stockId, qty: 1 } },
          },
        }),
      ),
    );
    await prisma.stockReservation.create({
      data: { sessionId, stockId, offerId, qty: 1, status: 'committed', expiresAt: new Date() },
    });
    if (!opts.cod && opts.authExpiresAt) {
      await prisma.paymentAuthorization.create({
        data: {
          subOrderId: subId,
          provider: 'fake',
          providerRef: `fake_auth_${subId}`,
          amountMinor: 2704n,
          status: 'authorized',
          authExpiresAt: opts.authExpiresAt,
        },
      });
    }
    return { orderId: order.id, subId };
  }

  it('sweepOrderDeadlines marks late, deduplicates reminders, and auto-cancels expired card + 7d COD', async () => {
    const now = new Date('2026-11-26T12:00:00.000Z');
    const lateUnpacked = await seedParcel({
      status: 'confirmed',
      placedAt: new Date('2026-11-25T10:00:00.000Z'),
      shipBy: new Date('2026-11-26T10:00:00.000Z'),
      authExpiresAt: new Date(now.getTime() + 30 * 3_600_000),
    });
    const packedNotLate = await seedParcel({
      status: 'packed',
      placedAt: new Date('2026-11-25T10:00:00.000Z'),
      shipBy: new Date('2026-11-26T10:00:00.000Z'),
      authExpiresAt: new Date(now.getTime() + 30 * 3_600_000),
    });
    const expiringCard = await seedParcel({
      status: 'packed',
      placedAt: new Date('2026-11-20T10:00:00.000Z'),
      authExpiresAt: new Date(now.getTime() + 6 * 3_600_000),
    });
    const oldCod = await seedParcel({
      status: 'confirmed',
      placedAt: new Date('2026-11-18T10:00:00.000Z'),
      cod: true,
    });

    const first = await sweepOrderDeadlines({ prisma, provider, logger, now });
    expect(first).toEqual({
      markedLate: 1,
      shipByReminders: 1,
      holdReminders: 2,
      cancelledCard: 1,
      cancelledCod: 1,
      cancelledBoxes: 0,
      refundedParts: 0,
    });

    // Running again immediately must not duplicate reminders or cancellations.
    const second = await sweepOrderDeadlines({ prisma, provider, logger, now });
    expect(second).toEqual({
      markedLate: 0,
      shipByReminders: 0,
      holdReminders: 0,
      cancelledCard: 0,
      cancelledCod: 0,
      cancelledBoxes: 0,
      refundedParts: 0,
    });

    const lateRow = await prisma.subOrder.findUniqueOrThrow({ where: { id: lateUnpacked.subId } });
    expect(lateRow.lateAt).not.toBeNull();
    const packedRow = await prisma.subOrder.findUniqueOrThrow({
      where: { id: packedNotLate.subId },
    });
    expect(packedRow.lateAt).toBeNull();

    const cancelledCard = await prisma.subOrder.findUniqueOrThrow({
      where: { id: expiringCard.subId },
    });
    expect(cancelledCard.status).toBe('cancelled');
    expect(cancelledCard.cancelReason).toBe('hold_expired');

    const cancelledCod = await prisma.subOrder.findUniqueOrThrow({ where: { id: oldCod.subId } });
    expect(cancelledCod.status).toBe('cancelled');
    expect(cancelledCod.cancelReason).toBe('late');

    // Two cancelled parcels returned 1 unit each -> stock went from 10 to 12.
    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.onHand).toBe(12);

    const reminders = await prisma.orderOutbox.count({
      where: {
        aggregateId: { in: [lateUnpacked.subId, packedNotLate.subId] },
        eventType: {
          in: [DomainEvent.SUBORDER_SHIP_BY_REMINDER, DomainEvent.PAYMENT_HOLD_EXPIRING],
        },
      },
    });
    expect(reminders).toBe(3);
  });

  it('one ship-by reminder for all parcels a seller has due that day (RV-138)', async () => {
    const now = new Date('2026-11-02T08:00:00.000Z');
    const subIds: string[] = [];
    for (let i = 0; i < 12; i++) {
      const { subId } = await seedParcel({
        status: 'confirmed',
        placedAt: new Date('2026-11-01T10:00:00.000Z'),
        shipBy: new Date('2026-11-02T18:00:00.000Z'),
        authExpiresAt: new Date('2026-11-08T10:00:00.000Z'),
      });
      subIds.push(subId);
    }
    const sweep = () => sweepOrderDeadlines({ prisma, provider, logger, now });
    expect((await sweep()).shipByReminders).toBe(1);
    expect((await sweep()).shipByReminders).toBe(0);
    const sent = await prisma.orderOutbox.findMany({
      where: {
        aggregateId: { in: subIds },
        eventType: DomainEvent.SUBORDER_SHIP_BY_REMINDER,
      },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.payload).toMatchObject({ kind: 'today', dueCount: 12, sellerId });
    expect(sent[0]?.payload).toHaveProperty('orderNumbers.length', 10);
    const marked = await prisma.subOrder.count({
      where: { id: { in: subIds }, shipByRemindedDayOfAt: now },
    });
    expect(marked).toBe(12);
    // The other tests count what their own sweep cancels.
    await prisma.subOrder.updateMany({
      where: { id: { in: subIds } },
      data: { status: 'cancelled' },
    });
  });

  it('a card parcel paid wholly with the wallet is cancelled after 7 days, money and stock back (RV-66)', async () => {
    const now = new Date('2026-11-26T12:00:00.000Z');
    const paidByWallet = async (placedAt: string) => {
      const made = await seedParcel({ status: 'packed', placedAt: new Date(placedAt) });
      const { accountId } = await prisma.order.findUniqueOrThrow({ where: { id: made.orderId } });
      await prisma.subOrder.update({
        where: { id: made.subId },
        data: { walletPaidMinor: 2704n },
      });
      await prisma.$transaction(async (tx) => {
        await creditWalletForRefund(tx, accountId, randomUUID(), 2704n);
        await reserveParcelWallet(tx, made.subId, accountId, 2704n);
      });
      return { ...made, accountId };
    };
    const old = await paidByWallet('2026-11-19T10:00:00.000Z');
    const fresh = await paidByWallet('2026-11-20T10:00:00.000Z');
    const stockBefore = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });

    await sweepOrderDeadlines({ prisma, provider, logger, now });

    expect(await prisma.subOrder.findUniqueOrThrow({ where: { id: old.subId } })).toMatchObject({
      status: 'cancelled',
      cancelledBy: 'system',
      cancelReason: 'late',
    });
    expect(await walletBalance(prisma, old.accountId)).toBe(2704n);
    expect(await walletBalance(prisma, fresh.accountId)).toBe(0n);
    const stock = await prisma.stock.findUniqueOrThrow({ where: { id: stockId } });
    expect(stock.onHand).toBe(stockBefore.onHand + 1);
    expect((await prisma.subOrder.findUniqueOrThrow({ where: { id: fresh.subId } })).status).toBe(
      'packed',
    );
  });

  it('two boxes (plan/50 SH2): late while one waits, admin told of a hold, both closed by a cancel', async () => {
    // Before every other order here, so only these are read.
    const now = new Date('2026-06-10T12:00:00.000Z');
    const placedAt = new Date('2026-06-05T10:00:00.000Z');
    const past = new Date('2026-06-09T10:00:00.000Z');
    const oneGone = await seedParcel({
      status: 'picked_up',
      placedAt,
      shipBy: past,
      boxes: [{ status: 'picked_up' }, { status: 'waiting' }],
    });
    const allGone = await seedParcel({
      status: 'picked_up',
      placedAt,
      shipBy: past,
      boxes: [{ status: 'picked_up' }, { status: 'picked_up' }],
    });
    const onePacked = await seedParcel({
      status: 'confirmed',
      placedAt,
      authExpiresAt: new Date(now.getTime() + 30 * 3_600_000),
      boxes: [{ status: 'packed' }, { status: 'waiting' }],
    });
    const closing = await seedParcel({
      status: 'confirmed',
      placedAt,
      authExpiresAt: new Date(now.getTime() + 6 * 3_600_000),
      boxes: [{ status: 'packed' }, { status: 'waiting' }],
    });
    await sweepOrderDeadlines({ prisma, provider, logger, now });

    const part = (id: string) =>
      prisma.subOrder.findUniqueOrThrow({ where: { id }, include: { parcels: true } });
    expect((await part(oneGone.subId)).lateAt).not.toBeNull();
    expect((await part(oneGone.subId)).status).toBe('picked_up');
    expect((await part(allGone.subId)).lateAt).toBeNull();
    const hold = await prisma.orderOutbox.findFirstOrThrow({
      where: { aggregateId: onePacked.subId, eventType: DomainEvent.PAYMENT_HOLD_EXPIRING },
    });
    expect(hold.payload).toMatchObject({ target: 'admin' });
    const closed = await part(closing.subId);
    expect([closed.status, ...closed.parcels.map((p) => p.status)]).toEqual([
      'cancelled',
      'cancelled',
      'cancelled',
    ]);
  });

  it('the overdue mail and the notices are about one box (plan/50 SH2)', async () => {
    const now = new Date('2026-06-20T12:00:00.000Z');
    const [code, newer] = ['P', 'N'].map((x) => `${x}-${randomUUID().slice(0, 8)}`);
    const { subId } = await seedParcel({
      status: 'picked_up',
      placedAt: new Date('2026-06-10T10:00:00.000Z'),
      boxes: [
        { status: 'picked_up', pickedUpAt: new Date('2026-06-12T10:00:00.000Z'), code: code ?? '' },
        {
          status: 'picked_up',
          pickedUpAt: new Date('2026-06-19T10:00:00.000Z'),
          code: newer ?? '',
        },
      ],
    });
    const add = vi.fn().mockResolvedValue(undefined);
    await sendOverdueDailyMail({
      prisma,
      reader: { orderAdmins: async () => [{ accountId: 'a1', email: 'admin@x.test' }] },
      mailQueue: { add },
      links: { adminDeliveries: () => 'https://admin.test/deliveries' },
      logger,
      startAt: new Date('2026-06-10T00:00:00.000Z'),
      now,
    });
    const text = String(add.mock.calls[0]?.[1]?.text);
    expect(text).toContain(code);
    expect(text).not.toContain(newer);

    const boxes = await prisma.parcel.findMany({
      where: { subOrderId: subId },
      orderBy: { boxNo: 'asc' },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: subId,
        parcelId: boxes[0]?.id ?? null,
        amountMinor: 2704n,
        status: 'succeeded',
        succeededAt: new Date(),
        idempotencyKey: `itest-${subId}`,
      },
    });
    const reader = createNoticeReader(prisma);
    expect(await reader.parcel(subId, boxes[0]?.id)).toMatchObject({
      box: { no: 1, count: 2, isCharged: true },
      items: [{ title: 'Sweeper Tee', qty: 1 }],
    });
    expect((await reader.parcel(subId, boxes[1]?.id))?.box?.isCharged).toBe(false);
    const whole = await reader.parcel(subId);
    expect(whole?.box).toBeUndefined();
    expect(whole?.items).toEqual([{ title: 'Sweeper Tee', qty: 2 }]);
  });

  it('sweepEscrowRelease releases 7d card & handed-in COD, skips un-handed-in COD, and notifies seller once', async () => {
    const now = new Date('2026-11-26T12:00:00.000Z');
    const deliveredOld = new Date('2026-11-18T12:00:00.000Z');

    const cardSub = await seedParcel({
      status: 'delivered',
      placedAt: new Date('2026-11-15T12:00:00.000Z'),
      deliveredAt: deliveredOld,
    });
    const codSub = await seedParcel({
      status: 'delivered',
      placedAt: new Date('2026-11-15T12:00:00.000Z'),
      deliveredAt: deliveredOld,
      cod: true,
    });

    const staff = await prisma.account.create({
      data: {
        email: `courier-${randomUUID().slice(0, 6)}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });
    await prisma.cashCollection.create({
      data: {
        subOrderId: codSub.subId,
        staffAccountId: staff.id,
        amountMinor: 2704n,
      },
    });

    const publish = vi.fn().mockResolvedValue(1);
    await sweepEscrowRelease({ prisma, redisPub: { publish }, logger, now });

    const cardJournal1 = await prisma.ledgerJournal.findFirst({
      where: { type: 'release', refType: 'sub_order', refId: cardSub.subId },
    });
    expect(cardJournal1).not.toBeNull();
    const codJournal1 = await prisma.ledgerJournal.findFirst({
      where: { type: 'release', refType: 'sub_order', refId: codSub.subId },
    });
    expect(codJournal1).toBeNull();

    const avail1 = await accountBalance(prisma, `seller_available:${sellerId}`);
    expect(avail1.creditMinor - avail1.debitMinor).toBe(1799n);

    // Re-running does not release card again or release un-handed-in COD.
    await sweepEscrowRelease({ prisma, redisPub: { publish }, logger, now });
    const cardJournalCount = await prisma.ledgerJournal.count({
      where: { type: 'release', refType: 'sub_order', refId: cardSub.subId },
    });
    expect(cardJournalCount).toBe(1);
    const codJournalAfterSecond = await prisma.ledgerJournal.findFirst({
      where: { type: 'release', refType: 'sub_order', refId: codSub.subId },
    });
    expect(codJournalAfterSecond).toBeNull();
    const availAfterSecond = await accountBalance(prisma, `seller_available:${sellerId}`);
    expect(availAfterSecond.creditMinor - availAfterSecond.debitMinor).toBe(1799n);

    // Hand in the COD cash -> next sweep releases codSub too.
    const receiver = await prisma.account.create({
      data: {
        email: `admin-${randomUUID().slice(0, 6)}@shopnetic.test`,
        plane: 'staff',
        status: 'active',
      },
    });
    const handin = await prisma.cashHandin.create({
      data: {
        id: randomUUID(),
        staffAccountId: staff.id,
        expectedMinor: 2704n,
        receivedMinor: 2704n,
        differenceMinor: 0n,
        confirmedBy: receiver.id,
      },
    });
    await prisma.cashCollection.update({
      where: { subOrderId: codSub.subId },
      data: { handinId: handin.id },
    });

    await sweepEscrowRelease({ prisma, redisPub: { publish }, logger, now });
    const codJournal2 = await prisma.ledgerJournal.findFirst({
      where: { type: 'release', refType: 'sub_order', refId: codSub.subId },
    });
    expect(codJournal2).not.toBeNull();
    const avail2 = await accountBalance(prisma, `seller_available:${sellerId}`);
    expect(avail2.creditMinor - avail2.debitMinor).toBe(3598n);

    const notifs = await prisma.notification.count({
      where: {
        accountId: sellerAccountId,
        eventId: { in: [`escrow_release:${cardSub.subId}`, `escrow_release:${codSub.subId}`] },
      },
    });
    expect(notifs).toBe(2);

    // RV-7: the wallet paid this COD parcel in full, so nobody ever hands in cash for it.
    const walletSub = await seedParcel({
      status: 'delivered',
      placedAt: new Date(now.getTime() - 12 * 86_400_000),
      deliveredAt: new Date(now.getTime() - 8 * 86_400_000),
      cod: true,
    });
    const releases = () =>
      prisma.ledgerJournal.count({
        where: { type: 'release', refType: 'sub_order', refId: walletSub.subId },
      });
    await prisma.subOrder.update({
      where: { id: walletSub.subId },
      data: { walletPaidMinor: 2703n },
    });
    await sweepEscrowRelease({ prisma, redisPub: { publish }, logger, now });
    expect(await releases()).toBe(0);
    await prisma.subOrder.update({
      where: { id: walletSub.subId },
      data: { walletPaidMinor: 2704n },
    });
    await sweepEscrowRelease({ prisma, redisPub: { publish }, logger, now });
    expect(await releases()).toBe(1);
  });

  it('sweepDisputeSla sends an overdue case to admins when no card refund is possible, once', async () => {
    const now = new Date('2026-11-26T12:00:00.000Z');
    const { orderId, subId } = await seedParcel({
      status: 'delivered',
      placedAt: new Date('2026-11-20T12:00:00.000Z'),
      deliveredAt: new Date('2026-11-22T12:00:00.000Z'),
      cod: true,
    });
    const dispute = await prisma.disputeCase.create({
      data: {
        caseNumber: `DISP-2026-${randomUUID().slice(0, 6).toUpperCase()}`,
        orderId,
        subOrderId: subId,
        buyerAccountId: randomUUID(),
        sellerId,
        claimReason: 'damaged',
        disputedAmountMinor: 2704n,
        status: 'seller_response_pending',
        sellerDeadlineAt: new Date('2026-11-25T12:00:00.000Z'),
      },
    });
    const deps = { prisma, payment: { prisma, provider, logger }, logger, now };

    const first = await sweepDisputeSla(deps);
    expect(first).toMatchObject({ autoRefunded: 0, escalated: 1 });
    const after = await prisma.disputeCase.findUniqueOrThrow({ where: { id: dispute.id } });
    expect(after.status).toBe('under_review');
    expect(
      await prisma.auditEvent.count({
        where: { targetId: dispute.id, action: 'dispute.sla_escalated' },
      }),
    ).toBe(1);

    const second = await sweepDisputeSla(deps);
    expect(second.escalated).toBe(0);
    expect(await prisma.paymentRefund.count({ where: { subOrderId: subId } })).toBe(0);
  });

  it('M1: sweepOrderDeadlines cancels parcels whose authorization status became expired without calling provider.void, leaving voided unchanged', async () => {
    const now = new Date('2026-12-02T12:00:00.000Z');
    const expiredParcel = await seedParcel({
      status: 'packed',
      placedAt: new Date('2026-12-02T10:00:00.000Z'),
      shipBy: new Date('2026-12-04T10:00:00.000Z'),
      authExpiresAt: new Date('2026-12-09T10:00:00.000Z'), // future authExpiresAt, cancelled by Stripe webhook -> expired
    });
    await prisma.paymentAuthorization.update({
      where: { subOrderId: expiredParcel.subId },
      data: { status: 'expired' },
    });

    const voidedParcel = await seedParcel({
      status: 'packed',
      placedAt: new Date('2026-12-02T10:00:00.000Z'),
      shipBy: new Date('2026-12-04T10:00:00.000Z'),
      authExpiresAt: new Date('2026-12-09T10:00:00.000Z'),
    });
    await prisma.subOrder.update({
      where: { id: voidedParcel.subId },
      data: { status: 'cancelled' },
    });
    await prisma.paymentAuthorization.update({
      where: { subOrderId: voidedParcel.subId },
      data: { status: 'voided' },
    });

    const voidSpy = vi.spyOn(provider, 'void');

    const res = await sweepOrderDeadlines({
      prisma,
      provider,
      logger,
      now,
    });
    expect(res.cancelledCard).toBeGreaterThanOrEqual(1);
    expect(voidSpy).not.toHaveBeenCalled();
    voidSpy.mockRestore();

    const subAfter = await prisma.subOrder.findUniqueOrThrow({
      where: { id: expiredParcel.subId },
    });
    expect(subAfter.status).toBe('cancelled');
    expect(subAfter.cancelReason).toBe('hold_expired');

    const voidedAuthAfter = await prisma.paymentAuthorization.findUniqueOrThrow({
      where: { subOrderId: voidedParcel.subId },
    });
    expect(voidedAuthAfter.status).toBe('voided');
  });
});
