import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { commissionJournal, saleJournal } from '../ledger/journals.js';
import { accountBalance, postJournal } from '../ledger/ledger.js';
import { FakePaymentProvider } from '../provider/fake-provider.js';
import { mayUseDatabase } from '../scratch-database.js';
import { inTransaction } from './common.js';
import { requestPickup } from './pickup.js';
import { beginRefund, runRefund } from './refund.js';
import { decideReturnEscalation } from './return-escalation.js';
import { settleAcceptedReturn } from './return-replacement.js';
import { stockSessionOf } from '../boxes/boxes.js';
import { returnCommittedStock } from './return-stock.js';
import { startSendBack } from './return-send-back.js';
import { SYSTEM_ACTOR, type PaymentContext } from './types.js';
import { beginVoid, requestVoid } from './void.js';

const hasDb = mayUseDatabase();

/**
 * plan/47 RT5: replacement parcels (RT-D8, RT-D9, RT-P9), send-back (RT-D12) and escalation
 * decisions (RT-P10). Runs on a scratch database seeded with the dev profile (it needs a real
 * offer with stock rows).
 */
describe.skipIf(!hasDb)('Returns RT5 (plan/47, integration)', () => {
  const prisma = getPrismaClient();
  let ctx: PaymentContext;
  let provider: FakePaymentProvider & { refunds: bigint[] };

  beforeEach(async () => {
    await prisma.paymentRefund.updateMany({
      where: { status: 'pending' },
      data: { status: 'failed' },
    });
    const p = new FakePaymentProvider() as FakePaymentProvider & { refunds: bigint[] };
    p.refunds = [];
    const refund = p.refund.bind(p);
    p.refund = async (params) => {
      p.refunds.push(params.amountMinor);
      return refund(params);
    };
    provider = p;
    ctx = { prisma, provider, timeoutMs: 400, logger: { info() {}, warn() {}, error() {} } };
  });

  afterAll(async () => {
    const sums = await prisma.ledgerEntry.aggregate({
      _sum: { debitMinor: true, creditMinor: true },
    });
    expect(sums._sum.debitMinor).toBe(sums._sum.creditMinor);
  });

  /** An active seeded offer whose stock is set to `free` units on one row. */
  async function offerWith(free: number) {
    const offer = await prisma.offer.findFirstOrThrow({
      where: { status: 'active', deletedAt: null, stocks: { some: {} } },
      include: { stocks: { orderBy: { id: 'asc' } } },
      orderBy: { id: 'asc' },
    });
    const [first, ...rest] = offer.stocks;
    if (!first) throw new Error('no stock row');
    await prisma.stock.update({ where: { id: first.id }, data: { onHand: free, reserved: 0 } });
    for (const s of rest) {
      await prisma.stock.update({ where: { id: s.id }, data: { onHand: 0, reserved: 0 } });
    }
    return { offerId: offer.id, variantId: offer.variantId, stockId: first.id };
  }

  /**
   * A delivered card parcel: tee $20.00 × qty (tax $2.00), with `mug` a mug $10.00 (tax $0.80),
   * shipping $4.99, captured, sale and commission posted.
   */
  async function parcel(offer: { offerId: string; variantId: string }, qty = 1, mug = false) {
    const seller = randomUUID();
    const buyer = randomUUID();
    const items = 2000n * BigInt(qty) + (mug ? 1000n : 0n);
    const tax = 200n + (mug ? 80n : 0n);
    const total = items + 499n + tax;
    const commission = (items * 1000n + 5000n) / 10000n;
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT5-${randomUUID().slice(0, 16)}`,
        accountId: buyer,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: 'card',
        itemsSubtotalMinor: items,
        shippingTotalMinor: 499n,
        taxTotalMinor: tax,
        grandTotalMinor: total,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: seller,
            sellerNameSnapshot: 'itest',
            status: 'delivered',
            deliveredAt: new Date(),
            handlingDays: 2,
            itemsSubtotalMinor: items,
            shippingMinor: 499n,
            taxMinor: tax,
            totalMinor: total,
            commissionBps: 1000,
            commissionMinor: commission,
            lines: {
              create: [
                {
                  offerId: offer.offerId,
                  variantId: offer.variantId,
                  productId: randomUUID(),
                  titleSnapshot: { en: 'Tee' },
                  qty,
                  unitPriceMinor: 2000n,
                  lineTotalMinor: 2000n * BigInt(qty),
                  taxMinor: 200n,
                },
                ...(mug
                  ? [
                      {
                        offerId: offer.offerId,
                        variantId: offer.variantId,
                        productId: randomUUID(),
                        titleSnapshot: { en: 'Mug' },
                        qty: 1,
                        unitPriceMinor: 1000n,
                        lineTotalMinor: 1000n,
                        taxMinor: 80n,
                      },
                    ]
                  : []),
              ],
            },
          },
        },
      },
      include: { subOrders: { include: { lines: { orderBy: { lineTotalMinor: 'desc' } } } } },
    });
    const sub = order.subOrders[0];
    const line = sub?.lines[0];
    if (!sub || !line) throw new Error('no parcel');
    const mugLine = sub.lines[1]?.id ?? '';
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub.id,
        provider: 'fake',
        providerRef: `auth_${sub.id}`,
        amountMinor: total,
        status: 'captured',
        authExpiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: sub.id,
        authorizationId: auth.id,
        amountMinor: total,
        status: 'succeeded',
        providerRef: `ch_${sub.id}`,
        chargeRef: `ch_${sub.id}`,
        idempotencyKey: `capture:${sub.id}:1`,
        succeededAt: new Date(),
      },
    });
    const amounts = {
      itemsMinor: items,
      platformDiscountMinor: 0n,
      pointsDiscountMinor: 0n,
      shippingMinor: 499n,
      taxMinor: tax,
      shippingTaxMinor: 0n,
      totalMinor: total,
    };
    const ref = { subOrderId: sub.id, sellerId: seller };
    await inTransaction(prisma, async (tx) => {
      await postJournal(tx, saleJournal(ref, amounts));
      const c = commissionJournal(ref, amounts, commission);
      if (c) await postJournal(tx, c);
    });
    return { orderId: order.id, sub: sub.id, line: line.id, mugLine, seller, buyer, total };
  }

  async function returnOf(
    p: { orderId: string; sub: string; seller: string; buyer: string },
    lines: {
      orderLineId: string;
      qty: number;
      inspection: 'resellable' | 'damaged' | 'rejected';
    }[],
    o: {
      resolution?: 'refund' | 'replace';
      reasonKind?: 'seller_fault' | 'changed_mind';
      status?: 'accepted' | 'rejected';
    } = {},
  ) {
    const reasonKind = o.reasonKind ?? 'seller_fault';
    return prisma.returnRequest.create({
      data: {
        returnNumber: `RT-I5${randomUUID().slice(0, 8).toUpperCase()}`,
        orderId: p.orderId,
        subOrderId: p.sub,
        buyerAccountId: p.buyer,
        sellerId: p.seller,
        status: o.status ?? 'accepted',
        resolution: o.resolution ?? 'refund',
        reasonKind,
        pickupFeeMinor: 499n,
        pickupFeePayer: reasonKind === 'changed_mind' ? 'buyer' : 'seller',
        decidedAt: new Date(),
        escalationDeadlineAt: lines.some((l) => l.inspection === 'rejected')
          ? new Date(Date.now() + 7 * 86_400_000)
          : null,
        lines: {
          create: lines.map((l) => ({
            orderLineId: l.orderLineId,
            qty: l.qty,
            reason: reasonKind === 'changed_mind' ? 'no_longer_needed' : 'wrong_item',
            inspection: l.inspection,
            inspectionNote: l.inspection === 'rejected' ? 'used' : null,
          })),
        },
      },
    });
  }

  async function settle(returnId: string) {
    const next = await inTransaction(prisma, (tx) => settleAcceptedReturn(tx, returnId));
    if (next.kind === 'refund' && next.call) await runRefund(ctx, next.call);
    return next;
  }

  const balanceOf = async (code: string) => {
    const b = await accountBalance(prisma, code);
    return b.creditMinor - b.debitMinor;
  };

  describe('replacement (RT-D8, RT-P9)', () => {
    it('accepted replace: a $0 parcel, units taken under the return, nothing paid', async () => {
      const offer = await offerWith(10);
      const p = await parcel(offer, 2);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 2, inspection: 'damaged' }], {
        resolution: 'replace',
      });
      const escrowBefore = await balanceOf(`escrow:${p.seller}`);

      const next = await settle(ret.id);
      expect(next.kind).toBe('replacement');
      if (next.kind !== 'replacement') return;

      const sub = await prisma.subOrder.findUniqueOrThrow({
        where: { id: next.subOrderId },
        include: { lines: true },
      });
      // Mutation proof (a): copy the original prices and these fail.
      expect(sub).toMatchObject({
        orderId: p.orderId,
        sellerId: p.seller,
        status: 'confirmed',
        itemsSubtotalMinor: 0n,
        shippingMinor: 0n,
        taxMinor: 0n,
        totalMinor: 0n,
        commissionMinor: 0n,
        replacementOfReturnId: ret.id,
      });
      expect(sub.lines).toHaveLength(1);
      expect(sub.lines[0]).toMatchObject({
        offerId: offer.offerId,
        qty: 2,
        unitPriceMinor: 0n,
        lineTotalMinor: 0n,
        taxMinor: 0n,
        replacementOfLineId: p.line,
        changedMindReturnable: false,
      });
      const stock = await prisma.stock.findUniqueOrThrow({ where: { id: offer.stockId } });
      expect(stock.onHand).toBe(8);
      const reservations = await prisma.stockReservation.findMany({
        where: { sessionId: ret.id },
      });
      expect(reservations).toMatchObject([{ status: 'committed', qty: 2, offerId: offer.offerId }]);
      expect(
        stockSessionOf({ replacementOfReturnId: ret.id, order: { checkoutSessionId: 'x' } }),
      ).toBe(ret.id);

      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back).toMatchObject({ status: 'replacement_sent', replacementSubOrderId: sub.id });
      // No authorization, capture, refund, journal or escrow move for the replacement.
      expect(await prisma.paymentAuthorization.count({ where: { subOrderId: sub.id } })).toBe(0);
      expect(await prisma.paymentCapture.count({ where: { subOrderId: sub.id } })).toBe(0);
      expect(await prisma.paymentRefund.count({ where: { returnId: ret.id } })).toBe(0);
      expect(
        await prisma.ledgerJournal.count({ where: { refType: 'sub_order', refId: sub.id } }),
      ).toBe(0);
      expect(await balanceOf(`escrow:${p.seller}`)).toBe(escrowBefore);
      const outbox = await prisma.orderOutbox.findFirst({
        where: { aggregateId: ret.id, eventType: 'return.replacement_sent' },
      });
      expect(outbox?.payload).toMatchObject({ replacementSubOrderId: sub.id });

      // Cancelling the replacement gives back only its own units.
      await inTransaction(prisma, (tx) =>
        returnCommittedStock(tx, stockSessionOf({ ...sub, order: { checkoutSessionId: 'none' } }), [
          offer.offerId,
        ]),
      );
      expect((await prisma.stock.findUniqueOrThrow({ where: { id: offer.stockId } })).onHand).toBe(
        10,
      );
    });

    it('picked up without a capture; delivered parcels move no money', async () => {
      const offer = await offerWith(5);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'damaged' }], {
        resolution: 'replace',
      });
      const next = await settle(ret.id);
      if (next.kind !== 'replacement') throw new Error('expected a replacement');
      // The audit row needs a real account.
      const staff = (await prisma.account.findFirstOrThrow({ select: { id: true } })).id;
      await prisma.subOrder.update({ where: { id: next.subOrderId }, data: { status: 'packed' } });
      // The replacement was made with its box.
      const { id: boxId } = await prisma.parcel.findFirstOrThrow({
        where: { subOrderId: next.subOrderId, status: 'waiting' },
      });
      const { parcelCode: code } = await prisma.parcel.update({
        where: { id: boxId },
        data: {
          status: 'packed',
          parcelCode: `R5${randomUUID().slice(0, 10)}`.toUpperCase(),
          assignedTo: staff,
        },
      });
      expect(
        await requestPickup(ctx, boxId, {
          staffAccountId: staff,
          parcelCode: code ?? '',
        }),
      ).toEqual({ status: 'succeeded' });
      const sub = await prisma.subOrder.findUniqueOrThrow({ where: { id: next.subOrderId } });
      expect(sub.status).toBe('picked_up');
      expect(await prisma.paymentCapture.count({ where: { subOrderId: next.subOrderId } })).toBe(0);
    });

    it('out of stock by then: refunded instead, buyer told', async () => {
      const offer = await offerWith(0);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'resellable' }], {
        resolution: 'replace',
      });
      const next = await settle(ret.id);
      expect(next).toMatchObject({ kind: 'refund', replacementUnavailable: true });
      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back.status).toBe('refunded');
      expect(await prisma.subOrder.count({ where: { replacementOfReturnId: ret.id } })).toBe(0);
      const outbox = await prisma.orderOutbox.findFirst({
        where: { aggregateId: ret.id, eventType: 'return.replacement_sent' },
      });
      expect(outbox?.payload).toMatchObject({ unavailable: true });
    });

    it('replacement parcel cancelled: the return is refunded from the original instead', async () => {
      const offer = await offerWith(5);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'damaged' }], {
        resolution: 'replace',
      });
      const next = await settle(ret.id);
      if (next.kind !== 'replacement') throw new Error('expected a replacement');

      // Review fix: before it, the cancel "succeeded" and the buyer had neither item nor money.
      expect(await requestVoid(ctx, next.subOrderId, SYSTEM_ACTOR)).toEqual({
        status: 'succeeded',
      });
      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back.status).toBe('refunded');
      const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
      // Paid by the original parcel, at the original price (tee 2000 + its tax 160).
      expect(refund).toMatchObject({ subOrderId: p.sub, status: 'succeeded' });
      expect(provider.refunds).toEqual([refund.amountMinor]);
      expect(
        await prisma.returnEvent.count({
          where: { returnId: ret.id, type: 'return.replacement_failed' },
        }),
      ).toBe(1);
      const outbox = await prisma.orderOutbox.findFirst({
        where: {
          aggregateId: ret.id,
          eventType: 'return.replacement_sent',
          payload: { path: ['failed'], equals: true },
        },
      });
      expect(outbox?.payload).toMatchObject({ failed: true, failReason: 'cancelled' });

      // A second cancel call changes nothing.
      expect(await requestVoid(ctx, next.subOrderId, SYSTEM_ACTOR)).toEqual({
        status: 'succeeded',
      });
      expect(await prisma.paymentRefund.count({ where: { returnId: ret.id } })).toBe(1);
      expect(provider.refunds).toHaveLength(1);
    });

    it('replacement not delivered or cancelled in a transaction: the refund is written for the sweeper', async () => {
      for (const step of ['void', 'refund'] as const) {
        const offer = await offerWith(5);
        const p = await parcel(offer);
        const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'damaged' }], {
          resolution: 'replace',
        });
        const next = await settle(ret.id);
        if (next.kind !== 'replacement') throw new Error('expected a replacement');
        const call = await inTransaction(prisma, async (tx) =>
          step === 'void'
            ? (await beginVoid(tx, next.subOrderId)) === null
            : (await beginRefund(tx, next.subOrderId, 'full')) === null,
        );
        // No call on the replacement itself; the return's card refund waits for the settle sweeper.
        expect(call).toBe(true);
        const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
        expect(back.status).toBe('accepted');
        expect(await prisma.paymentRefund.findFirst({ where: { returnId: ret.id } })).toMatchObject(
          { subOrderId: p.sub, status: 'pending' },
        );
        const ev = await prisma.returnEvent.findFirstOrThrow({
          where: { returnId: ret.id, type: 'return.replacement_failed' },
        });
        expect(ev.payload).toMatchObject({
          reason: step === 'void' ? 'cancelled' : 'not_delivered',
        });
      }
    });

    it('a returned replacement is refunded from the original paid line, never replaced again', async () => {
      const offer = await offerWith(10);
      const p = await parcel(offer);
      const first = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'damaged' }], {
        resolution: 'replace',
      });
      const made = await settle(first.id);
      if (made.kind !== 'replacement') throw new Error('expected a replacement');
      const repl = await prisma.subOrder.findUniqueOrThrow({
        where: { id: made.subOrderId },
        include: { lines: true },
      });
      await prisma.subOrder.update({
        where: { id: repl.id },
        data: { status: 'delivered', deliveredAt: new Date() },
      });
      const replLine = repl.lines[0]?.id ?? '';

      // Mutation proof (b): drop the RT-D9 guard and this makes a second parcel.
      const second = await returnOf(
        { ...p, sub: repl.id },
        [{ orderLineId: replLine, qty: 1, inspection: 'damaged' }],
        { resolution: 'replace' },
      );
      const next = await settle(second.id);
      expect(next.kind).toBe('refund');
      expect(await prisma.subOrder.count({ where: { replacementOfReturnId: second.id } })).toBe(0);

      const refund = await prisma.paymentRefund.findFirstOrThrow({
        where: { returnId: second.id },
      });
      // The original parcel paid it, all of it back (whole parcel, seller fault): tee $20.00, its
      // tax share $1.60 (no Stripe Tax: $2.00 split over items and shipping), $4.99 shipping and
      // its $0.40 tax. The replacement was priced 0.
      expect(refund).toMatchObject({
        subOrderId: p.sub,
        status: 'succeeded',
        itemsMinor: 2000n,
        itemTaxMinor: 160n,
        shippingMinor: 499n,
        amountMinor: p.total,
      });
      expect(provider.refunds).toEqual([p.total]);
      const line = await prisma.returnLine.findFirstOrThrow({ where: { returnId: second.id } });
      expect(line).toMatchObject({ refundId: refund.id, refundItemsMinor: 2000n });
    });
  });

  describe('rejection and escalation (RT-D11, RT-D12, RT-P10)', () => {
    it('not escalated: send-back task; nothing else to send back twice', async () => {
      const offer = await offerWith(3);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'rejected' }], {
        status: 'rejected',
      });
      const moved = await inTransaction(prisma, (tx) =>
        startSendBack(tx, ret.id, 'not_escalated', { type: 'system', accountId: null }),
      );
      expect(moved).toBe(true);
      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back).toMatchObject({
        status: 'sending_back',
        assignedTo: null,
        returnCodeHash: null,
        escalationDeadlineAt: null,
      });
      expect(
        await inTransaction(prisma, (tx) =>
          startSendBack(tx, ret.id, 'not_escalated', { type: 'system', accountId: null }),
        ),
      ).toBe(false);
    });

    it('staff refund a wholly rejected return: seller-fault refund, the seller pays the pickup', async () => {
      const offer = await offerWith(3);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'rejected' }], {
        status: 'rejected',
        reasonKind: 'changed_mind',
      });
      await prisma.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'under_review' },
      });
      const staff = randomUUID();
      const call = await inTransaction(prisma, (tx) =>
        decideReturnEscalation(tx, ret.id, 'refund', staff),
      );
      if (call) await runRefund(ctx, call);
      const back = await prisma.returnRequest.findUniqueOrThrow({
        where: { id: ret.id },
        include: { lines: true },
      });
      expect(back).toMatchObject({
        status: 'refunded',
        reasonKind: 'seller_fault',
        pickupFeePayer: 'seller',
      });
      expect(back.lines[0]?.inspection).toBe('damaged');
      const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
      // Whole parcel, seller fault: everything back, no pickup fee off the buyer.
      expect(refund.amountMinor).toBe(p.total);
      expect(refund.pickupFeeMinor).toBe(499n);
      const event = await prisma.orderOutbox.findFirst({
        where: { aggregateId: ret.id, eventType: 'return.escalation_decided' },
      });
      expect(event?.payload).toMatchObject({ decision: 'refund' });
    });

    it('staff refund after a partial refund: a second refund for the rest, fee not taken twice', async () => {
      const offer = await offerWith(3);
      const p = await parcel(offer, 1, true);
      const ret = await returnOf(
        p,
        [
          { orderLineId: p.line, qty: 1, inspection: 'resellable' },
          { orderLineId: p.mugLine, qty: 1, inspection: 'rejected' },
        ],
        { reasonKind: 'changed_mind' },
      );
      const first = await settle(ret.id);
      expect(first.kind).toBe('refund');
      const firstRefund = await prisma.paymentRefund.findFirstOrThrow({
        where: { returnId: ret.id },
      });
      // Tee $20.00 + its $1.60 tax share − $4.99 pickup (changed mind, not the whole parcel).
      expect(firstRefund).toMatchObject({ amountMinor: 1661n, pickupFeeMinor: 499n });

      await prisma.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'under_review' },
      });
      const call = await inTransaction(prisma, (tx) =>
        decideReturnEscalation(tx, ret.id, 'refund', randomUUID()),
      );
      if (call) await runRefund(ctx, call);
      const refunds = await prisma.paymentRefund.findMany({
        where: { returnId: ret.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(refunds).toHaveLength(2);
      // Mug $10.00 + $0.80 tax, no second pickup fee.
      expect(refunds[1]).toMatchObject({
        status: 'succeeded',
        amountMinor: 1080n,
        pickupFeeMinor: 0n,
        idempotencyKey: `refund:return:${ret.id}:r2:1`,
      });
      const lines = await prisma.returnLine.findMany({ where: { returnId: ret.id } });
      expect(new Set(lines.map((l) => l.refundId))).toEqual(
        new Set([refunds[0]?.id, refunds[1]?.id]),
      );
      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back).toMatchObject({
        status: 'refunded',
        reasonKind: 'changed_mind',
        refundId: refunds[1]?.id,
      });
    });

    it('staff uphold: the rejected items go back to the buyer', async () => {
      const offer = await offerWith(3);
      const p = await parcel(offer);
      const ret = await returnOf(p, [{ orderLineId: p.line, qty: 1, inspection: 'rejected' }], {
        status: 'rejected',
      });
      await prisma.returnRequest.update({
        where: { id: ret.id },
        data: { status: 'under_review' },
      });
      const call = await inTransaction(prisma, (tx) =>
        decideReturnEscalation(tx, ret.id, 'uphold', randomUUID()),
      );
      expect(call).toBeNull();
      const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
      expect(back.status).toBe('sending_back');
      expect(await prisma.paymentRefund.count({ where: { returnId: ret.id } })).toBe(0);
      await expect(
        inTransaction(prisma, (tx) => decideReturnEscalation(tx, ret.id, 'refund', randomUUID())),
      ).rejects.toMatchObject({ code: 'INVALID_STATE' });
    });
  });
});
