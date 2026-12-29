import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import type { DocumentSnapshot } from '@shopnetic/contracts';
import { buildCreditNoteSnapshot } from '../documents/snapshot.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import {
  commissionJournal,
  payoutOutsideJournal,
  releaseJournalAfterReturns,
  saleJournal,
} from '../ledger/journals.js';
import { accountBalance, postJournal } from '../ledger/ledger.js';
import type { OperationParams, OperationResult } from '../provider/provider.js';
import { FakePaymentProvider } from '../provider/fake-provider.js';
import { computeDayRollup } from '../reports/rollup.js';
import { mayUseDatabase } from '../scratch-database.js';
import {
  findTaxRecordCandidates,
  recordParcelTax,
  type TaxTransactionsClient,
} from '../tax/tax-record.js';
import { inTransaction } from './common.js';
import { runRefund } from './refund.js';
import {
  beginReturnRefund,
  escrowTakenByReturns,
  requestReturnRefund,
  runReturnRefund,
} from './return-refund.js';
import { settlePending } from './settle.js';
import { PaymentError, type PaymentContext } from './types.js';

const hasDb = mayUseDatabase();

type Behaviour = 'ok' | 'throw' | { failed: string };

/** The same key moves money once, like Stripe. */
class TestProvider extends FakePaymentProvider {
  refunds: { key: string; amountMinor: bigint }[] = [];
  next: Behaviour[] = [];
  private moved = new Map<string, OperationResult>();

  override async refund(p: OperationParams): Promise<OperationResult> {
    this.refunds.push({ key: p.idempotencyKey, amountMinor: p.amountMinor });
    const b = this.next.shift() ?? 'ok';
    if (b === 'throw') throw new Error('network');
    const done: OperationResult =
      this.moved.get(p.idempotencyKey) ??
      (typeof b === 'object'
        ? { status: 'failed', code: b.failed }
        : { status: 'succeeded', providerRef: `re_${p.idempotencyKey}` });
    this.moved.set(p.idempotencyKey, done);
    return done;
  }
}

interface LineSpec {
  unit: bigint;
  qty: number;
  /** The line's own tax (Stripe line amount_tax). */
  ownTax: bigint;
  platformDiscount?: bigint;
}

describe.skipIf(!hasDb)('Return refunds (plan/47 RT3, integration)', () => {
  const prisma = getPrismaClient();
  let provider: TestProvider;
  let ctx: PaymentContext;

  beforeEach(async () => {
    // Nothing pending from other tests may be picked up by the sweeper here.
    await prisma.paymentRefund.updateMany({
      where: { status: 'pending' },
      data: { status: 'failed' },
    });
    provider = new TestProvider();
    ctx = { prisma, provider, timeoutMs: 400, logger: { info() {}, warn() {}, error() {} } };
  });

  afterAll(async () => {
    const sums = await prisma.ledgerEntry.aggregate({
      _sum: { debitMinor: true, creditMinor: true },
    });
    expect(sums._sum.debitMinor).toBe(sums._sum.creditMinor);
  });

  /**
   * Example A of plan/47 section 3 by default: tee $20.00 + mug $10.00, shipping $4.99, tax 8 %
   * ($2.40 items + $0.40 shipping, Stripe Tax), total $37.79, commission $3.00, captured, sale and
   * commission posted.
   */
  async function parcel(
    o: {
      lines?: LineSpec[];
      captured?: bigint;
      pointsDiscount?: bigint;
      buyer?: string;
    } = {},
  ) {
    const specs = o.lines ?? [
      { unit: 2000n, qty: 1, ownTax: 160n },
      { unit: 1000n, qty: 1, ownTax: 80n },
    ];
    const seller = randomUUID();
    const buyer = o.buyer ?? randomUUID();
    const items = specs.reduce((s, l) => s + l.unit * BigInt(l.qty), 0n);
    const platformDiscount = specs.reduce((s, l) => s + (l.platformDiscount ?? 0n), 0n);
    const shippingTax = 40n;
    const itemTax = specs.reduce((s, l) => s + l.ownTax, 0n);
    const tax = itemTax + shippingTax;
    const total = items - platformDiscount + 499n + tax;
    const commission = ((items * 1000n + 5000n) / 10000n) as bigint;
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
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
            itemsSubtotalMinor: items,
            platformDiscountMinor: platformDiscount,
            pointsDiscountMinor: o.pointsDiscount ?? 0n,
            shippingMinor: 499n,
            taxMinor: tax,
            shippingTaxMinor: shippingTax,
            taxCalculationRef: `taxcalc_it_${randomUUID()}`,
            totalMinor: total,
            commissionBps: 1000,
            commissionMinor: commission,
          },
        },
      },
      include: { subOrders: true },
    });
    const sub = order.subOrders[0];
    if (!sub) throw new Error('no parcel');
    // Checkout stores own tax + shipping-tax share by gross amount, last line the remainder.
    const lineIds: string[] = [];
    let usedShare = 0n;
    for (const [i, l] of specs.entries()) {
      const gross = l.unit * BigInt(l.qty);
      const share =
        i === specs.length - 1 ? shippingTax - usedShare : (gross * shippingTax) / items;
      usedShare += share;
      const row = await prisma.orderLine.create({
        data: {
          subOrderId: sub.id,
          offerId: randomUUID(),
          variantId: randomUUID(),
          productId: randomUUID(),
          titleSnapshot: { en: `Item ${i + 1}` },
          qty: l.qty,
          unitPriceMinor: l.unit,
          lineTotalMinor: gross,
          taxMinor: l.ownTax + share,
          platformDiscountMinor: l.platformDiscount ?? 0n,
        },
      });
      lineIds.push(row.id);
    }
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
        amountMinor: o.captured ?? total,
        status: 'succeeded',
        providerRef: `ch_${sub.id}`,
        chargeRef: `ch_${sub.id}`,
        idempotencyKey: `capture:${sub.id}:1`,
        succeededAt: new Date(),
      },
    });
    const amounts = {
      itemsMinor: items,
      platformDiscountMinor: platformDiscount,
      pointsDiscountMinor: o.pointsDiscount ?? 0n,
      shippingMinor: 499n,
      taxMinor: tax,
      shippingTaxMinor: shippingTax,
      totalMinor: total,
    };
    const ref = { subOrderId: sub.id, sellerId: seller };
    await inTransaction(prisma, async (tx) => {
      await postJournal(tx, saleJournal(ref, amounts));
      const c = commissionJournal(ref, amounts, commission);
      if (c) await postJournal(tx, c);
    });
    return { sub: sub.id, seller, buyer, lineIds, amounts, commission, total, orderId: order.id };
  }

  async function acceptedReturn(
    p: { sub: string; seller: string; buyer: string; orderId: string },
    lines: {
      orderLineId: string;
      qty: number;
      inspection?: 'resellable' | 'damaged' | 'rejected';
    }[],
    reasonKind: 'seller_fault' | 'changed_mind' = 'changed_mind',
  ): Promise<{ id: string; returnNumber: string }> {
    const returnNumber = `RT-IT${randomUUID().slice(0, 8).toUpperCase()}`;
    return prisma.returnRequest.create({
      data: {
        returnNumber,
        orderId: p.orderId,
        subOrderId: p.sub,
        buyerAccountId: p.buyer,
        sellerId: p.seller,
        status: 'accepted',
        resolution: 'refund',
        reasonKind,
        pickupFeeMinor: 499n,
        pickupFeePayer: reasonKind === 'changed_mind' ? 'buyer' : 'seller',
        decidedAt: new Date(),
        lines: {
          create: lines.map((l) => ({
            orderLineId: l.orderLineId,
            qty: l.qty,
            reason: reasonKind === 'changed_mind' ? 'no_longer_needed' : 'damaged',
            inspection: l.inspection ?? 'resellable',
          })),
        },
      },
      select: { id: true, returnNumber: true },
    });
  }

  async function refundNow(returnId: string) {
    const call = await inTransaction(prisma, (tx) => beginReturnRefund(tx, returnId));
    if (!call) throw new Error('no refund call');
    return { call, outcome: await runRefund(ctx, call) };
  }

  const balanceOf = async (code: string) => {
    const b = await accountBalance(prisma, code);
    return b.creditMinor - b.debitMinor;
  };

  async function release(p: Awaited<ReturnType<typeof parcel>>) {
    await inTransaction(prisma, async (tx) => {
      const taken = await escrowTakenByReturns(tx, p.sub, p.seller);
      const draft = releaseJournalAfterReturns(
        { subOrderId: p.sub, sellerId: p.seller },
        p.amounts,
        p.commission,
        taken,
      );
      if (draft) await postJournal(tx, draft);
    });
  }

  it('Example A before release: $5.81 to the card, escrow −$10.00 + $0.80, release pays the rest', async () => {
    const p = await parcel();
    const mug = p.lineIds[1] ?? '';
    const ret = await acceptedReturn(p, [{ orderLineId: mug, qty: 1 }]);
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(2700n);

    const { outcome } = await refundNow(ret.id);
    expect(outcome).toEqual({ status: 'succeeded' });
    expect(provider.refunds).toEqual([{ key: `refund:return:${ret.id}:1`, amountMinor: 581n }]);

    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund).toMatchObject({
      status: 'succeeded',
      reason: 'return',
      amountMinor: 581n,
      itemsMinor: 1000n,
      itemTaxMinor: 80n,
      pickupFeeMinor: 499n,
      commissionBackMinor: 80n,
      adminFeeMinor: 20n,
    });
    const journals = await prisma.ledgerJournal.findMany({
      where: { refType: 'refund', refId: refund.id },
      select: { type: true },
    });
    expect(journals.map((j) => j.type).sort()).toEqual(['commission_reversal', 'refund']);
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(2700n - 1000n + 80n);
    const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(back.status).toBe('refunded');
    expect(back.refundId).toBe(refund.id);
    const line = await prisma.returnLine.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(line.refundItemsMinor).toBe(1000n);
    expect(line.refundAdminFeeMinor).toBe(20n);

    // RT-D2: the release still runs at its time and pays only what is left.
    await release(p);
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(0n);
    expect(await balanceOf(`seller_available:${p.seller}`)).toBe(1780n);

    // Same refund again: nothing moves twice.
    await expect(inTransaction(prisma, (tx) => beginReturnRefund(tx, ret.id))).resolves.toBeNull();
    expect(provider.refunds).toHaveLength(1);
  });

  it('after release with enough available: taken from available, nothing owed', async () => {
    const p = await parcel();
    await release(p);
    expect(await balanceOf(`seller_available:${p.seller}`)).toBe(2700n);
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    expect(await balanceOf(`seller_available:${p.seller}`)).toBe(2700n + 80n - 1000n);
    expect(await balanceOf(`seller_receivable:${p.seller}`)).toBe(0n);
  });

  it('after release with too little available: the rest becomes owed (receivable + owed_since)', async () => {
    const p = await parcel();
    await release(p);
    // The seller was paid out already.
    await inTransaction(prisma, (tx) =>
      postJournal(tx, payoutOutsideJournal(randomUUID(), p.seller, 2700n)),
    );
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    // Commission back $0.80 lands in available first and is used; $9.20 is owed.
    expect(await balanceOf(`seller_available:${p.seller}`)).toBe(0n);
    expect(await balanceOf(`seller_receivable:${p.seller}`)).toBe(-920n);
    const setting = await prisma.sellerPayoutSetting.findUnique({ where: { sellerId: p.seller } });
    expect(setting?.owedSince).not.toBeNull();
  });

  it('seller-fault whole parcel refunds shipping and charges the seller the pickup', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(
      p,
      [
        { orderLineId: p.lineIds[0] ?? '', qty: 1, inspection: 'damaged' },
        { orderLineId: p.lineIds[1] ?? '', qty: 1, inspection: 'damaged' },
      ],
      'seller_fault',
    );
    await refundNow(ret.id);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.amountMinor).toBe(p.total);
    expect(refund.shippingMinor).toBe(499n);
    // Escrow: −(items 3000 + pickup 499) + commission back (300 − 60 admin fee).
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(2700n - 3000n - 499n + 240n);
  });

  it('refunds only accepted lines of a partly rejected return', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [
      { orderLineId: p.lineIds[0] ?? '', qty: 1, inspection: 'rejected' },
      { orderLineId: p.lineIds[1] ?? '', qty: 1, inspection: 'resellable' },
    ]);
    await refundNow(ret.id);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.amountMinor).toBe(581n);
  });

  it('two returns of one parcel; a third that would pass the captured amount is refused (409)', async () => {
    const p = await parcel({
      lines: [{ unit: 1000n, qty: 3, ownTax: 240n }],
      captured: 1200n,
    });
    const line = p.lineIds[0] ?? '';
    const r1 = await acceptedReturn(p, [{ orderLineId: line, qty: 1 }]);
    await refundNow(r1.id);
    // A refunded line is closed, so the next units of it can be returned.
    const r2 = await acceptedReturn(p, [{ orderLineId: line, qty: 1 }]);
    await refundNow(r2.id);
    const r3 = await acceptedReturn(p, [{ orderLineId: line, qty: 1 }]);
    expect(provider.refunds.map((r) => r.amountMinor)).toEqual([581n, 581n]);
    const err = await inTransaction(prisma, (tx) => beginReturnRefund(tx, r3.id)).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PaymentError);
    expect(err instanceof PaymentError ? err.code : null).toBe('REFUND_EXCEEDS_CAPTURED');
    expect(await prisma.paymentRefund.count({ where: { returnId: r3.id } })).toBe(0);
  });

  it('the units of one line add up across returns (cent remainders on the last)', async () => {
    const p = await parcel({ lines: [{ unit: 333n, qty: 3, ownTax: 80n }] });
    const line = p.lineIds[0] ?? '';
    const refunds: bigint[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await acceptedReturn(p, [{ orderLineId: line, qty: 1 }], 'seller_fault');
      await refundNow(r.id);
      const row = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: r.id } });
      refunds.push(row.itemTaxMinor);
    }
    expect(refunds).toEqual([26n, 27n, 27n]);
  });

  it('a lost answer stays pending and the settle sweeper finishes it with the same key', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    provider.next = ['throw'];
    const { outcome } = await refundNow(ret.id);
    expect(outcome).toEqual({ status: 'pending' });
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } })).status).toBe(
      'accepted',
    );
    await prisma.paymentRefund.updateMany({
      where: { returnId: ret.id },
      data: { nextAttemptAt: new Date(Date.now() - 60_000) },
    });
    await settlePending(ctx);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.status).toBe('succeeded');
    expect(new Set(provider.refunds.map((r) => r.key))).toEqual(
      new Set([`refund:return:${ret.id}:1`]),
    );
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } })).status).toBe(
      'refunded',
    );
  });

  it('a final refusal leaves the return accepted; admin retry uses a new key and the same amount', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    provider.next = [{ failed: 'card_declined' }];
    const { outcome } = await refundNow(ret.id);
    expect(outcome).toEqual({ status: 'failed', code: 'card_declined' });
    expect((await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } })).status).toBe(
      'accepted',
    );
    expect(
      await prisma.ledgerJournal.count({
        where: {
          refType: 'refund',
          refId: (await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } })).id,
        },
      }),
    ).toBe(0);

    // The hook of a retry runs once, in its transaction; asking again starts no new try (RV-63).
    let tries = 0;
    const retry = () =>
      requestReturnRefund(ctx, ret.id, { type: 'staff', accountId: null }, async (tx) => {
        const row = await tx.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
        expect(row).toMatchObject({ status: 'pending', tryNo: 2 });
        tries += 1;
      });
    expect(await retry()).toEqual({ status: 'succeeded' });
    expect(await retry()).toEqual({ status: 'succeeded' });
    expect(tries).toBe(1);
    expect(provider.refunds.map((r) => [r.key, r.amountMinor])).toEqual([
      [`refund:return:${ret.id}:1`, 581n],
      [`refund:return:${ret.id}:2`, 581n],
    ]);
  });

  it('the parcel can no longer be refunded whole after a return refund', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    const { requestRefund } = await import('./refund.js');
    await expect(
      requestRefund(ctx, p.sub, 'full', { type: 'staff', accountId: null }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('tax: a partial Stripe reversal with only the returned line (scope lines)', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    await prisma.taxTransaction.create({
      data: {
        subOrderId: p.sub,
        kind: 'sale',
        stripeRef: `tax_sale_${p.sub}`,
        reference: p.sub,
        amountTaxMinor: 280n,
      },
    });
    const reversals: Stripe.Tax.TransactionCreateReversalParams[] = [];
    const transactions: TaxTransactionsClient = {
      createFromCalculation: async () => {
        throw new Error('sale is recorded');
      },
      createReversal: async (params) => {
        reversals.push(params);
        return { id: `tax_rev_${randomUUID()}` } as Stripe.Tax.Transaction;
      },
      retrieve: async (id) =>
        ({ id, shipping_cost: { amount: 499, amount_tax: 40 } }) as Stripe.Tax.Transaction,
      listLineItems: async (id) =>
        [
          { id: `${id}-1`, reference: p.lineIds[0], amount: 2000, amount_tax: 160 },
          { id: `${id}-2`, reference: p.lineIds[1], amount: 1000, amount_tax: 80 },
        ].map((l) => l as Stripe.Tax.TransactionLineItem),
    };
    const result = await recordParcelTax(
      { prisma, transactions, logger: { info() {}, warn() {} } },
      p.sub,
    );
    expect(result).toMatchObject({ status: 'recorded', reversals: 1 });
    expect(reversals[0]).toMatchObject({
      mode: 'partial',
      line_items: [{ original_line_item: `tax_sale_${p.sub}-2`, amount: -1000, amount_tax: -80 }],
    });
    expect(reversals[0]?.shipping_cost).toBeUndefined();
    const row = await prisma.taxTransaction.findFirstOrThrow({
      where: { subOrderId: p.sub, kind: 'reversal' },
    });
    expect(row.amountTaxMinor).toBe(-80n);
  });

  it('tax: Stripe knows the line by its checkout line and after discounts (RV-6)', async () => {
    const p = await parcel({
      lines: [
        { unit: 2000n, qty: 1, ownTax: 160n },
        { unit: 1000n, qty: 1, ownTax: 72n, platformDiscount: 100n },
      ],
    });
    const { order, lines } = await prisma.subOrder.findUniqueOrThrow({
      where: { id: p.sub },
      include: { order: true, lines: { orderBy: { id: 'asc' } } },
    });
    const checkoutLineIds = lines.map(() => randomUUID());
    await prisma.checkoutSession.create({
      data: {
        id: order.checkoutSessionId,
        accountId: order.accountId,
        expiresAt: new Date(),
        lines: {
          create: lines.map((l, n) => ({
            id: checkoutLineIds[n] ?? '',
            cartItemId: randomUUID(),
            offerId: l.offerId,
            sellerId: randomUUID(),
            variantId: l.variantId,
            productId: l.productId,
            qty: l.qty,
            unitPriceMinor: l.unitPriceMinor,
            titleSnapshot: {},
            sellerNameSnapshot: 'itest',
          })),
        },
      },
    });
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    await prisma.taxTransaction.create({
      data: {
        subOrderId: p.sub,
        kind: 'sale',
        stripeRef: `tax_sale_${p.sub}`,
        reference: p.sub,
        amountTaxMinor: 280n,
      },
    });
    const reversals: Stripe.Tax.TransactionCreateReversalParams[] = [];
    const transactions: TaxTransactionsClient = {
      createFromCalculation: async () => {
        throw new Error('sale is recorded');
      },
      createReversal: async (params) => {
        reversals.push(params);
        return { id: `tax_rev_${randomUUID()}` } as Stripe.Tax.Transaction;
      },
      retrieve: async (id) =>
        ({ id, shipping_cost: { amount: 499, amount_tax: 40 } }) as Stripe.Tax.Transaction,
      listLineItems: async (id) =>
        [
          { id: `${id}-1`, reference: checkoutLineIds[0], amount: 2000, amount_tax: 160 },
          { id: `${id}-2`, reference: checkoutLineIds[1], amount: 900, amount_tax: 72 },
        ].map((l) => l as Stripe.Tax.TransactionLineItem),
    };
    const result = await recordParcelTax(
      { prisma, transactions, logger: { info() {}, warn() {} } },
      p.sub,
    );
    expect(result).toMatchObject({ status: 'recorded', reversals: 1 });
    expect(reversals[0]).toMatchObject({
      mode: 'partial',
      line_items: [{ original_line_item: `tax_sale_${p.sub}-2`, amount: -900, amount_tax: -72 }],
    });
    expect(reversals[0]?.shipping_cost).toBeUndefined();
    const row = await prisma.taxTransaction.findFirstOrThrow({
      where: { subOrderId: p.sub, kind: 'reversal' },
    });
    expect(row.amountTaxMinor).toBe(-72n);
  });

  it('tax: a line Stripe does not know goes to staff, not round for ever (RV-6)', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    await prisma.taxTransaction.create({
      data: {
        subOrderId: p.sub,
        kind: 'sale',
        stripeRef: `tax_sale_${p.sub}`,
        reference: p.sub,
        amountTaxMinor: 280n,
      },
    });
    const reversals: Stripe.Tax.TransactionCreateReversalParams[] = [];
    const transactions: TaxTransactionsClient = {
      createFromCalculation: async () => {
        throw new Error('sale is recorded');
      },
      createReversal: async (params) => {
        reversals.push(params);
        return { id: `tax_rev_${randomUUID()}` } as Stripe.Tax.Transaction;
      },
      retrieve: async (id) =>
        ({ id, shipping_cost: { amount: 499, amount_tax: 40 } }) as Stripe.Tax.Transaction,
      listLineItems: async (id) =>
        [
          { id: `${id}-1`, reference: p.lineIds[0], amount: 2000, amount_tax: 160 },
          { id: `${id}-2`, reference: 'another-line', amount: 1000, amount_tax: 80 },
        ].map((l) => l as Stripe.Tax.TransactionLineItem),
    };
    const result = await recordParcelTax(
      { prisma, transactions, logger: { info() {}, warn() {} } },
      p.sub,
    );
    expect(result).toEqual({ status: 'refused', kind: 'tax_not_recorded' });
    expect(reversals).toHaveLength(0);
    expect(
      await prisma.reconciliationIssue.count({
        where: { kind: 'tax_not_recorded', ourRef: p.sub },
      }),
    ).toBe(1);
    const due = await findTaxRecordCandidates(prisma, 100_000);
    expect(due.map((c) => c.subOrderId)).not.toContain(p.sub);
  });

  it('credit note: only the returned line and the pickup line, total = −refund', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    const invoice: DocumentSnapshot = {
      v: 1,
      kind: 'invoice',
      number: 'SN-INV-2026-000001',
      issuedAt: new Date().toISOString(),
      eventAt: new Date().toISOString(),
      currency: 'USD',
      orderNumber: 'IT-1',
      seller: { legalName: 'S', shopName: 'S', address: null, addressSource: 'none' },
      buyer: {
        name: 'B',
        line1: '1 Main',
        line2: null,
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
        country: 'US',
      },
      platform: { legalName: 'Shopnetic', address: 'Somewhere' },
      lines: [],
      shipping: { netMinor: 499, taxMinor: 40 },
      totals: { itemsMinor: 3000, shippingMinor: 499, taxMinor: 280, totalMinor: 3779 },
      payment: { method: 'card', brand: null, last4: null },
      taxExempt: false,
      creditNote: null,
    };
    const snap = await inTransaction(prisma, (tx) =>
      buildCreditNoteSnapshot(
        tx,
        refund.id,
        { number: invoice.number, snapshot: invoice },
        'SN-CN-2026-000001',
        new Date(),
      ),
    );
    expect(snap.creditNote?.reason).toBe('return');
    expect(snap.lines.map((l) => [l.title, l.netMinor, l.taxMinor])).toEqual([
      ['Item 2', -1000, -80],
      ['Return pickup', 499, 0],
    ]);
    expect(snap.shipping).toEqual({ netMinor: 0, taxMinor: 0 });
    expect(snap.totals.totalMinor).toBe(-581);
  });

  it('points: spent points come back in share, earned points are taken back in share', async () => {
    const buyer = randomUUID();
    // Points account with a 1000-point batch; the parcel used 300 of them (all platform discount).
    const p = await parcel({
      buyer,
      pointsDiscount: 300n,
      lines: [
        { unit: 2000n, qty: 1, ownTax: 160n, platformDiscount: 200n },
        { unit: 1000n, qty: 1, ownTax: 80n, platformDiscount: 100n },
      ],
    });
    await prisma.pointsAccount.create({ data: { accountId: buyer, balance: 700 + 25 } });
    const batch = await prisma.pointsEntry.create({
      data: {
        accountId: buyer,
        kind: 'adjust',
        points: 1000,
        remaining: 700,
        expiresAt: new Date(Date.now() + 86_400_000 * 300),
      },
    });
    const spend = await prisma.pointsEntry.create({
      data: {
        accountId: buyer,
        kind: 'spend',
        points: -300,
        orderId: p.orderId,
        subOrderId: p.sub,
      },
    });
    await prisma.pointsAllocation.create({
      data: { entryId: spend.id, batchId: batch.id, points: 300 },
    });
    // Earned 27 points on $27.00 paid items; 25 still unspent.
    await prisma.pointsEntry.create({
      data: {
        accountId: buyer,
        kind: 'earn',
        points: 27,
        remaining: 25,
        orderId: p.orderId,
        subOrderId: p.sub,
        expiresAt: new Date(Date.now() + 86_400_000 * 300),
      },
    });

    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.platformDiscountMinor).toBe(100n);
    expect(refund.pointsMinor).toBe(100n);
    const back = await prisma.pointsEntry.findFirstOrThrow({
      where: { kind: 'spend_reversed', refundId: refund.id },
    });
    expect(back.points).toBe(100);
    // Earned: 27 × 900 / 2700 = 9 points taken back.
    const taken = await prisma.pointsEntry.findFirstOrThrow({
      where: { kind: 'earn_reversed', refundId: refund.id },
    });
    expect(taken.points).toBe(-9);
    const acct = await prisma.pointsAccount.findUniqueOrThrow({ where: { accountId: buyer } });
    expect(acct.balance).toBe(725 + 100 - 9);
    expect(
      (await prisma.pointsEntry.findUniqueOrThrow({ where: { id: batch.id } })).remaining,
    ).toBe(800);
  });

  it('rollup counts the returned units and refund parts on the refund day', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    await refundNow(ret.id);
    const day = await computeDayRollup(prisma, new Date());
    const s = day.sellers.find((x) => x.sellerId === p.seller);
    expect(s).toMatchObject({
      refundsCount: 1,
      refundsMinor: 581n,
      refundedTaxMinor: 80n,
      refundedWithoutTaxMinor: 501n,
      refundedUnits: 1,
    });
    const prods = day.products.filter((x) => x.sellerId === p.seller);
    expect(prods.reduce((n, x) => n + x.refundedUnits, 0)).toBe(1);
    expect(prods.reduce((n, x) => n + x.refundedItemMinor, 0n)).toBe(1000n);
  });

  it('runReturnRefund on a refund that is no longer pending answers its status', async () => {
    const p = await parcel();
    const ret = await acceptedReturn(p, [{ orderLineId: p.lineIds[1] ?? '', qty: 1 }]);
    const { call } = await refundNow(ret.id);
    await expect(runReturnRefund(ctx, call)).resolves.toEqual({ status: 'succeeded' });
    expect(provider.refunds).toHaveLength(1);
    expect(ledgerAccounts.escrow(p.seller).code).toBe(`escrow:${p.seller}`);
  });
});
