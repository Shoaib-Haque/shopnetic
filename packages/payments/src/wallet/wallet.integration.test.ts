import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { anonymizeBlockers } from '../buyers/anonymize.js';
import { ledgerAccounts } from '../ledger/accounts.js';
import { releaseJournalAfterReturns } from '../ledger/journals.js';
import { accountBalance, postJournal } from '../ledger/ledger.js';
import type { OperationParams, OperationResult, VoidParams } from '../provider/provider.js';
import { FakePaymentProvider } from '../provider/fake-provider.js';
import { mayUseDatabase } from '../scratch-database.js';
import { collectCash } from '../operations/cash.js';
import { inTransaction } from '../operations/common.js';
import { requestPickup } from '../operations/pickup.js';
import { beginRefund, requestRefund, runRefund } from '../operations/refund.js';
import { findDocumentCandidates } from '../documents/issue.js';
import { findTaxRecordCandidates } from '../tax/tax-record.js';
import { beginReturnRefund, escrowTakenByReturns } from '../operations/return-refund.js';
import type { PaymentActor, PaymentContext } from '../operations/types.js';
import { requestVoid } from '../operations/void.js';
import {
  WalletError,
  cancelCashout,
  markCashoutPaid,
  requestCashout,
  reserveParcelWallet,
  walletBalance,
  walletSpendable,
} from './wallet.js';

const hasDb = mayUseDatabase();
const staff: PaymentActor = { type: 'staff', accountId: null };

/** Same key moves money once, like Stripe; records what each call asked for. */
class TestProvider extends FakePaymentProvider {
  calls: { op: string; amountMinor?: bigint }[] = [];
  private moved = new Map<string, OperationResult>();
  private act(op: string, key: string, amountMinor?: bigint): OperationResult {
    this.calls.push({ op, ...(amountMinor !== undefined ? { amountMinor } : {}) });
    const done = this.moved.get(key) ?? { status: 'succeeded', providerRef: `ref_${key}` };
    this.moved.set(key, done);
    return done;
  }
  override async capture(p: OperationParams) {
    return this.act('capture', p.idempotencyKey, p.amountMinor);
  }
  override async refund(p: OperationParams) {
    return this.act('refund', p.idempotencyKey, p.amountMinor);
  }
  override async void(p: VoidParams) {
    return this.act('void', p.idempotencyKey);
  }
  amounts(op: string) {
    return this.calls.filter((c) => c.op === op).map((c) => c.amountMinor);
  }
}

describe.skipIf(!hasDb)('Buyer wallet (plan/47 RT4, integration)', () => {
  const prisma = getPrismaClient();
  let provider: TestProvider;
  let ctx: PaymentContext;

  beforeEach(async () => {
    await prisma.paymentRefund.updateMany({
      where: { status: 'pending' },
      data: { status: 'failed' },
    });
    await prisma.paymentCapture.updateMany({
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

  const ledgerWallet = async (buyer: string) => {
    const b = await accountBalance(prisma, ledgerAccounts.buyerWallet(buyer).code);
    return b.creditMinor - b.debitMinor;
  };
  const balanceOf = async (code: string) => {
    const b = await accountBalance(prisma, code);
    return b.creditMinor - b.debitMinor;
  };

  /** The wallet entry and the ledger account always agree (RT-T6). */
  async function expectWallet(buyer: string, minor: bigint) {
    expect(await walletBalance(prisma, buyer)).toBe(minor);
    expect(await ledgerWallet(buyer)).toBe(minor);
  }

  /** Earlier wallet money: a refund credit with its journal (gateway → buyer_wallet). */
  async function fund(buyer: string, minor: bigint) {
    const refId = randomUUID();
    await inTransaction(prisma, async (tx) => {
      await tx.walletEntry.create({
        data: {
          buyerAccountId: buyer,
          kind: 'credit_refund',
          amountMinor: minor,
          refType: 'refund',
          refId,
        },
      });
      await postJournal(tx, {
        type: 'refund',
        refType: 'refund',
        refId,
        lines: [
          { account: ledgerAccounts.gatewayClearing, debitMinor: minor, creditMinor: 0n },
          { account: ledgerAccounts.buyerWallet(buyer), debitMinor: 0n, creditMinor: minor },
        ],
      });
    });
  }

  /**
   * One parcel: tee $20.00 (tax $1.60) + shipping $4.99 (tax $0.40) = $26.99, commission $2.00,
   * status packed and assigned. The wallet part is reserved as at placement; a card parcel gets
   * a hold for `authAmount` (default: the card part) unless the wallet pays all.
   */
  async function parcel(o: {
    method: 'card' | 'cod';
    wallet?: bigint;
    buyer?: string;
    authAmount?: bigint;
  }) {
    const buyer = o.buyer ?? randomUUID();
    const seller = randomUUID();
    const total = 2699n;
    const wallet = o.wallet ?? 0n;
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: buyer,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: o.method,
        itemsSubtotalMinor: 2000n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 200n,
        grandTotalMinor: total,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: seller,
            sellerNameSnapshot: 'itest',
            status: 'packed',
            itemsSubtotalMinor: 2000n,
            shippingMinor: 499n,
            taxMinor: 200n,
            shippingTaxMinor: 40n,
            taxCalculationRef: `taxcalc_it_${randomUUID()}`,
            totalMinor: total,
            walletPaidMinor: wallet,
            commissionBps: 1000,
            commissionMinor: 200n,
          },
        },
      },
      include: { subOrders: true },
    });
    const sub = order.subOrders[0]?.id ?? '';
    const line = await prisma.orderLine.create({
      data: {
        subOrderId: sub,
        offerId: randomUUID(),
        variantId: randomUUID(),
        productId: randomUUID(),
        titleSnapshot: { en: 'Tee' },
        qty: 1,
        unitPriceMinor: 2000n,
        lineTotalMinor: 2000n,
        taxMinor: 200n,
      },
    });
    const { id: staffId } = await prisma.account.create({
      data: { email: `${randomUUID()}@itest.test`, plane: 'staff', status: 'active' },
    });
    const code = `P-${randomUUID().slice(0, 8)}`;
    await prisma.parcel.create({
      data: {
        id: sub,
        subOrderId: sub,
        status: 'packed',
        parcelCode: code,
        assignedTo: staffId,
        assignedAt: new Date(),
      },
    });
    if (o.method === 'card' && (wallet < total || o.authAmount !== undefined)) {
      await prisma.paymentAuthorization.create({
        data: {
          subOrderId: sub,
          provider: 'fake',
          providerRef: `auth_${sub}`,
          amountMinor: o.authAmount ?? total - wallet,
          status: 'authorized',
          authExpiresAt: new Date(Date.now() + 86_400_000),
        },
      });
    }
    if (wallet > 0n) {
      await fund(buyer, wallet);
      await inTransaction(prisma, (tx) => reserveParcelWallet(tx, sub, buyer, wallet));
    }
    return { sub, seller, buyer, total, staffId, code, orderId: order.id, lineId: line.id };
  }

  const pickup = (p: { sub: string; staffId: string; code: string }) =>
    requestPickup(ctx, p.sub, { staffAccountId: p.staffId, parcelCode: p.code });

  it('placement reserves the wallet part: spend entry, buyer_wallet → wallet_reserved', async () => {
    const reservedBefore = await balanceOf(ledgerAccounts.walletReserved.code);
    const p = await parcel({ method: 'card', wallet: 1000n });
    await expectWallet(p.buyer, 0n);
    expect(await balanceOf(ledgerAccounts.walletReserved.code)).toBe(reservedBefore + 1000n);
    const entries = await prisma.walletEntry.findMany({ where: { buyerAccountId: p.buyer } });
    expect(entries.map((e) => [e.kind, e.amountMinor]).sort()).toEqual([
      ['credit_refund', 1000n],
      ['spend', -1000n],
    ]);
    // The same reservation twice writes nothing.
    await inTransaction(prisma, (tx) => reserveParcelWallet(tx, p.sub, p.buyer, 1000n));
    await expectWallet(p.buyer, 0n);
  });

  it('part wallet / part card: the card is captured for total − wallet only', async () => {
    const p = await parcel({ method: 'card', wallet: 1000n });
    const reservedBefore = await balanceOf(ledgerAccounts.walletReserved.code);
    expect(await pickup(p)).toEqual({ status: 'succeeded' });
    expect(provider.amounts('capture')).toEqual([p.total - 1000n]);
    // Paid moment: the wallet part moves wallet_reserved → escrow with the capture.
    expect(await balanceOf(ledgerAccounts.walletReserved.code)).toBe(reservedBefore - 1000n);
    // Same escrow as a card-only parcel: items less commission.
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(1800n);
  });

  it('a hold for the full total despite the wallet is refused at capture', async () => {
    const p = await parcel({ method: 'card', wallet: 1000n, authAmount: 2699n });
    await expect(pickup(p)).rejects.toMatchObject({ code: 'AMOUNT_MISMATCH' });
    expect(provider.amounts('capture')).toEqual([]);
  });

  it('cancel before pickup: the hold is voided and the wallet part comes back', async () => {
    const p = await parcel({ method: 'card', wallet: 1000n });
    await prisma.subOrder.update({ where: { id: p.sub }, data: { status: 'cancelled' } });
    expect(await requestVoid(ctx, p.sub, staff)).toEqual({ status: 'succeeded' });
    expect(provider.calls.map((c) => c.op)).toEqual(['void']);
    await expectWallet(p.buyer, 1000n);
    const back = await prisma.walletEntry.findFirstOrThrow({
      where: { buyerAccountId: p.buyer, kind: 'spend_reversal' },
    });
    expect(back).toMatchObject({ amountMinor: 1000n, refType: 'sub_order', refId: p.sub });
  });

  it('full refund after pickup: card part to the card, wallet part to the wallet (pro rata)', async () => {
    const p = await parcel({ method: 'card', wallet: 1000n });
    await pickup(p);
    expect(await requestRefund(ctx, p.sub, 'full', staff)).toEqual({ status: 'succeeded' });
    expect(provider.amounts('refund')).toEqual([p.total - 1000n]);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { subOrderId: p.sub } });
    expect(refund).toMatchObject({
      amountMinor: p.total,
      walletPartMinor: 1000n,
      status: 'succeeded',
    });
    await expectWallet(p.buyer, 1000n);
    expect(await balanceOf(`escrow:${p.seller}`)).toBe(0n);
  });

  it('refused at the door (card + wallet): parts add up to the refund, card part ≤ captured', async () => {
    const p = await parcel({ method: 'card', wallet: 999n });
    await pickup(p);
    await requestRefund(ctx, p.sub, 'buyer_refused', staff);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { subOrderId: p.sub } });
    const card = provider.amounts('refund')[0] ?? 0n;
    expect(card + refund.walletPartMinor).toBe(refund.amountMinor);
    expect(refund.walletPartMinor).toBe((refund.amountMinor * 999n) / p.total);
    expect(card).toBeLessThanOrEqual(p.total - 999n);
    await expectWallet(p.buyer, refund.walletPartMinor);
  });

  it('wallet-only card parcel: no hold, sale at pickup, refund wholly to the wallet', async () => {
    const p = await parcel({ method: 'card', wallet: 2699n });
    expect(await prisma.paymentAuthorization.count({ where: { subOrderId: p.sub } })).toBe(0);
    expect(await pickup(p)).toEqual({ status: 'succeeded' });
    expect(provider.calls).toEqual([]);
    const sale = await prisma.ledgerJournal.count({
      where: { type: 'sale', refType: 'sub_order', refId: p.sub },
    });
    expect(sale).toBe(1);
    // The paid moment: a capture of 0 with no authorization (invoices, tax, reports find it).
    const cap = await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: p.sub } });
    expect(cap).toMatchObject({ amountMinor: 0n, status: 'succeeded', authorizationId: null });
    expect(cap.succeededAt).not.toBeNull();
    const paid = await prisma.orderOutbox.findFirstOrThrow({
      where: { aggregateId: p.sub, eventType: 'payment.captured' },
    });
    expect(paid.payload).toMatchObject({ subOrderId: p.sub, amountMinor: 0, walletMinor: 2699 });
    // The invoice and tax-record sweeps see it as paid.
    const docs = await findDocumentCandidates(prisma, 10_000);
    expect(docs.some((d) => d.kind === 'invoice' && d.subOrderId === p.sub)).toBe(true);
    const taxDue = await findTaxRecordCandidates(prisma, 10_000);
    expect(taxDue.some((t) => t.subOrderId === p.sub)).toBe(true);
    // Picked up twice (lost answer): still one capture row.
    expect(await pickup(p)).toEqual({ status: 'succeeded' });
    expect(await requestRefund(ctx, p.sub, 'full', staff)).toEqual({ status: 'succeeded' });
    expect(provider.calls).toEqual([]);
    await expectWallet(p.buyer, 2699n);
  });

  it('COD + wallet: the door takes only the rest; refused before cash gives the wallet part back', async () => {
    const p = await parcel({ method: 'cod', wallet: 700n });
    await pickup(p);
    await inTransaction(prisma, (tx) => collectCash(tx, p.sub, p.staffId));
    const cash = await prisma.cashCollection.findFirstOrThrow({ where: { subOrderId: p.sub } });
    expect(cash.amountMinor).toBe(p.total - 700n);

    const q = await parcel({ method: 'cod', wallet: 700n });
    await pickup(q);
    // Refused at the door, as delivery does it: no cash was taken.
    await expect(
      inTransaction(prisma, (tx) => beginRefund(tx, q.sub, 'buyer_refused')),
    ).resolves.toBeNull();
    await expectWallet(q.buyer, 700n);
  });

  it('COD return → refunded to the wallet at once, ledger balanced, return refunded', async () => {
    const p = await parcel({ method: 'cod' });
    await pickup(p);
    await inTransaction(prisma, (tx) => collectCash(tx, p.sub, p.staffId));
    await prisma.subOrder.update({
      where: { id: p.sub },
      data: { status: 'delivered', deliveredAt: new Date() },
    });
    const ret = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-IT${randomUUID().slice(0, 8).toUpperCase()}`,
        orderId: p.orderId,
        subOrderId: p.sub,
        buyerAccountId: p.buyer,
        sellerId: p.seller,
        status: 'accepted',
        resolution: 'refund',
        reasonKind: 'seller_fault',
        pickupFeeMinor: 499n,
        pickupFeePayer: 'seller',
        decidedAt: new Date(),
        lines: {
          create: [{ orderLineId: p.lineId, qty: 1, reason: 'damaged', inspection: 'damaged' }],
        },
      },
    });
    await expect(inTransaction(prisma, (tx) => beginReturnRefund(tx, ret.id))).resolves.toBeNull();
    expect(provider.calls).toEqual([]);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.status).toBe('succeeded');
    expect(refund.walletPartMinor).toBe(refund.amountMinor);
    await expectWallet(p.buyer, refund.amountMinor);
    const back = await prisma.returnRequest.findUniqueOrThrow({ where: { id: ret.id } });
    expect(back.status).toBe('refunded');
    expect(back.walletEntryId).not.toBeNull();
  });

  it('return after release of a card + wallet parcel: wallet share back to the wallet', async () => {
    const p = await parcel({ method: 'card', wallet: 1000n });
    await pickup(p);
    await prisma.subOrder.update({
      where: { id: p.sub },
      data: { status: 'delivered', deliveredAt: new Date() },
    });
    await inTransaction(prisma, async (tx) => {
      const taken = await escrowTakenByReturns(tx, p.sub, p.seller);
      const amounts = {
        itemsMinor: 2000n,
        platformDiscountMinor: 0n,
        pointsDiscountMinor: 0n,
        shippingMinor: 499n,
        taxMinor: 200n,
        shippingTaxMinor: 40n,
        totalMinor: p.total,
      };
      const draft = releaseJournalAfterReturns(
        { subOrderId: p.sub, sellerId: p.seller },
        amounts,
        200n,
        taken,
      );
      if (draft) await postJournal(tx, draft);
    });
    const ret = await prisma.returnRequest.create({
      data: {
        returnNumber: `RT-IT${randomUUID().slice(0, 8).toUpperCase()}`,
        orderId: p.orderId,
        subOrderId: p.sub,
        buyerAccountId: p.buyer,
        sellerId: p.seller,
        status: 'accepted',
        resolution: 'refund',
        reasonKind: 'changed_mind',
        pickupFeeMinor: 499n,
        pickupFeePayer: 'buyer',
        decidedAt: new Date(),
        lines: {
          create: [
            { orderLineId: p.lineId, qty: 1, reason: 'no_longer_needed', inspection: 'resellable' },
          ],
        },
      },
    });
    const call = await inTransaction(prisma, (tx) => beginReturnRefund(tx, ret.id));
    if (!call) throw new Error('expected a card refund');
    await runRefund(ctx, call);
    const refund = await prisma.paymentRefund.findFirstOrThrow({ where: { returnId: ret.id } });
    expect(refund.walletPartMinor).toBe((refund.amountMinor * 1000n) / p.total);
    expect(provider.amounts('refund')).toEqual([refund.amountMinor - refund.walletPartMinor]);
    await expectWallet(p.buyer, refund.walletPartMinor);
  });

  describe('cash-out (RT-P4)', () => {
    it('request → mark paid → balance 0, journal buyer_wallet → wallet_cashout_clearing', async () => {
      const buyer = randomUUID();
      const admin = randomUUID();
      await fund(buyer, 1500n);
      const row = await inTransaction(prisma, (tx) => requestCashout(tx, buyer, null));
      expect(row.amountMinor).toBe(1500n);
      // An open request is not spendable at checkout.
      expect(await walletSpendable(prisma, buyer)).toBe(0n);
      const open = await prisma.walletCashoutRequest.findUniqueOrThrow({ where: { id: row.id } });
      const clearingBefore = await balanceOf(ledgerAccounts.walletCashoutClearing.code);
      await inTransaction(prisma, (tx) =>
        markCashoutPaid(tx, {
          id: row.id,
          adminAccountId: admin,
          reference: 'TRX-1',
          paidAt: new Date('2026-12-01T00:00:00Z'),
          expectedUpdatedAt: open.updatedAt,
        }),
      );
      await expectWallet(buyer, 0n);
      expect(await balanceOf(ledgerAccounts.walletCashoutClearing.code)).toBe(
        clearingBefore + 1500n,
      );
      const paid = await prisma.walletCashoutRequest.findUniqueOrThrow({ where: { id: row.id } });
      expect(paid).toMatchObject({ status: 'paid', reference: 'TRX-1', adminAccountId: admin });
      expect(paid.walletEntryId).not.toBeNull();
      // Paid twice: refused, nothing moves.
      await expect(
        inTransaction(prisma, (tx) =>
          markCashoutPaid(tx, {
            id: row.id,
            adminAccountId: admin,
            reference: 'TRX-1',
            paidAt: new Date(),
            expectedUpdatedAt: paid.updatedAt,
          }),
        ),
      ).rejects.toMatchObject({ code: 'CASHOUT_NOT_OPEN' });
      await expectWallet(buyer, 0n);
    });

    it('a second open request is refused; amount rules ($1.00 to the balance)', async () => {
      const buyer = randomUUID();
      await fund(buyer, 500n);
      await expect(
        inTransaction(prisma, (tx) => requestCashout(tx, buyer, 99n)),
      ).rejects.toMatchObject({ code: 'CASHOUT_TOO_SMALL' });
      await expect(
        inTransaction(prisma, (tx) => requestCashout(tx, buyer, 501n)),
      ).rejects.toMatchObject({ code: 'CASHOUT_OVER_BALANCE' });
      await inTransaction(prisma, (tx) => requestCashout(tx, buyer, 200n));
      await expect(
        inTransaction(prisma, (tx) => requestCashout(tx, buyer, 100n)),
      ).rejects.toBeInstanceOf(WalletError);
      expect(await walletSpendable(prisma, buyer)).toBe(300n);
    });

    it('cancel leaves the balance; a stale screen is refused', async () => {
      const buyer = randomUUID();
      await fund(buyer, 800n);
      const row = await inTransaction(prisma, (tx) => requestCashout(tx, buyer, null));
      await expect(
        inTransaction(prisma, (tx) =>
          cancelCashout(tx, {
            id: row.id,
            adminAccountId: randomUUID(),
            reason: 'no reply',
            expectedUpdatedAt: new Date(0),
          }),
        ),
      ).rejects.toMatchObject({ code: 'STALE' });
      const open = await prisma.walletCashoutRequest.findUniqueOrThrow({ where: { id: row.id } });
      await inTransaction(prisma, (tx) =>
        cancelCashout(tx, {
          id: row.id,
          adminAccountId: randomUUID(),
          reason: 'no reply',
          expectedUpdatedAt: open.updatedAt,
        }),
      );
      await expectWallet(buyer, 800n);
      expect(await walletSpendable(prisma, buyer)).toBe(800n);
    });

    it('paying more than the balance is refused (balance fell after the request)', async () => {
      const buyer = randomUUID();
      await fund(buyer, 1000n);
      const row = await inTransaction(prisma, (tx) => requestCashout(tx, buyer, null));
      // The money left meanwhile (e.g. spent before the request rule existed).
      const p = await parcel({ method: 'card', buyer, wallet: 0n });
      await inTransaction(prisma, (tx) => reserveParcelWallet(tx, p.sub, buyer, 400n));
      const open = await prisma.walletCashoutRequest.findUniqueOrThrow({ where: { id: row.id } });
      await expect(
        inTransaction(prisma, (tx) =>
          markCashoutPaid(tx, {
            id: row.id,
            adminAccountId: randomUUID(),
            reference: 'X',
            paidAt: new Date(),
            expectedUpdatedAt: open.updatedAt,
          }),
        ),
      ).rejects.toMatchObject({ code: 'CASHOUT_OVER_BALANCE' });
      await expectWallet(buyer, 600n);
    });
  });

  it('anonymize is blocked while the wallet has money or an open cash-out', async () => {
    const buyer = randomUUID();
    expect(await anonymizeBlockers(prisma, buyer)).not.toContain('wallet_not_settled');
    await fund(buyer, 300n);
    expect(await anonymizeBlockers(prisma, buyer)).toContain('wallet_not_settled');
  });
});
