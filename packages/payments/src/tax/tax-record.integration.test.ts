import { randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { getPrismaClient } from '@shopnetic/db';
import { mayUseDatabase } from '../scratch-database.js';
import {
  TAX_RECORD_REFUSED,
  findTaxRecordCandidates,
  recordParcelTax,
  type TaxTransactionsClient,
} from './tax-record.js';
import { codSaleJournal } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';

type Call =
  | { op: 'sale'; params: Stripe.Tax.TransactionCreateFromCalculationParams; key: string }
  | { op: 'reversal'; params: Stripe.Tax.TransactionCreateReversalParams; key: string };

/** Two lines ($3.29 + $3.30 tax) and shipping ($0.50 tax), like probe check 2. */
function fakeStripe(o: { failSale?: Error } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const lines = (txId: string): Stripe.Tax.TransactionLineItem[] =>
    [
      { id: `${txId}-l1`, reference: 'line-1', amount: 4000, amount_tax: 329 },
      { id: `${txId}-l2`, reference: 'line-2', amount: 4000, amount_tax: 330 },
    ].map((l) => l as Stripe.Tax.TransactionLineItem);
  const tx = (id: string): Stripe.Tax.Transaction =>
    ({ id, shipping_cost: { amount: 599, amount_tax: 50 } }) as Stripe.Tax.Transaction;
  const client: TaxTransactionsClient = {
    createFromCalculation: async (params, options) => {
      if (o.failSale) throw o.failSale;
      calls.push({ op: 'sale', params, key: options?.idempotencyKey ?? '' });
      return tx(`tax_sale_${randomUUID().slice(0, 8)}_${(n += 1)}`);
    },
    createReversal: async (params, options) => {
      calls.push({ op: 'reversal', params, key: options?.idempotencyKey ?? '' });
      return tx(`tax_rev_${randomUUID().slice(0, 8)}_${(n += 1)}`);
    },
    retrieve: async (id) => tx(id),
    listLineItems: async (id) => lines(id),
  };
  return { client, calls };
}

const logger = { info: () => undefined, warn: () => undefined };

describe.skipIf(!mayUseDatabase())('Tax recording in Stripe (plan/33 TX3, integration)', () => {
  const prisma = getPrismaClient();

  async function parcel(o: { method?: 'card' | 'cod'; calc?: string | null } = {}) {
    const order = await prisma.order.create({
      data: {
        orderNumber: `IT-${randomUUID().slice(0, 18)}`,
        accountId: randomUUID(),
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: o.method ?? 'card',
        itemsSubtotalMinor: 8000n,
        shippingTotalMinor: 599n,
        taxTotalMinor: 709n,
        grandTotalMinor: 9308n,
        shippingAddress: {},
        subOrders: {
          create: {
            sellerId: randomUUID(),
            sellerNameSnapshot: 'itest',
            status: 'picked_up',
            itemsSubtotalMinor: 8000n,
            shippingMinor: 599n,
            taxMinor: 709n,
            shippingTaxMinor: 50n,
            totalMinor: 9308n,
            taxCalculationRef: o.calc === undefined ? `taxcalc_it_${randomUUID()}` : o.calc,
          },
        },
      },
      include: { subOrders: true },
    });
    const sub = order.subOrders[0];
    if (!sub) throw new Error('no parcel');
    return sub.id;
  }

  async function captured(sub: string) {
    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId: sub,
        provider: 'fake',
        providerRef: `auth_${randomUUID()}`,
        amountMinor: 9308n,
        status: 'captured',
      },
    });
    await prisma.paymentCapture.create({
      data: {
        subOrderId: sub,
        authorizationId: auth.id,
        amountMinor: 9308n,
        idempotencyKey: `capture:${sub}:1`,
        status: 'succeeded',
        succeededAt: new Date(),
      },
    });
    return auth.id;
  }

  async function refunded(sub: string, authorizationId: string, reason: 'full' | 'buyer_refused') {
    return (
      await prisma.paymentRefund.create({
        data: {
          subOrderId: sub,
          authorizationId,
          amountMinor: reason === 'full' ? 9308n : 8659n,
          reason,
          idempotencyKey: `refund:${sub}:${randomUUID()}`,
          status: 'succeeded',
          succeededAt: new Date(),
        },
      })
    ).id;
  }

  async function lostChargeback(sub: string, amountMinor = 9308n) {
    const capture = await prisma.paymentCapture.findUniqueOrThrow({ where: { subOrderId: sub } });
    return (
      await prisma.chargeback.create({
        data: {
          disputeRef: `dp_${randomUUID()}`,
          subOrderId: sub,
          captureId: capture.id,
          amountMinor,
          reason: 'fraudulent',
          status: 'lost',
          openedAt: new Date(),
          closedAt: new Date(),
          outcome: 'lost',
        },
      })
    ).id;
  }

  const rows = (sub: string) =>
    prisma.taxTransaction.findMany({ where: { subOrderId: sub }, orderBy: { createdAt: 'asc' } });
  const listed = async (sub: string) =>
    (await findTaxRecordCandidates(prisma, 10_000)).some((c) => c.subOrderId === sub);

  it('records nothing before the money is in, or without a calculation', async () => {
    const { client, calls } = fakeStripe();
    const unpaid = await parcel();
    expect(await recordParcelTax({ prisma, transactions: client, logger }, unpaid)).toEqual({
      status: 'not_due',
    });
    const fakeRate = await parcel({ calc: null });
    await captured(fakeRate);
    expect(await recordParcelTax({ prisma, transactions: client, logger }, fakeRate)).toEqual({
      status: 'not_due',
    });
    expect(calls).toHaveLength(0);
    expect(await listed(unpaid)).toBe(false);
    expect(await listed(fakeRate)).toBe(false);
  });

  it('records the sale once after capture, with the per-parcel key (TX-T13, TX-T15)', async () => {
    const { client, calls } = fakeStripe();
    const sub = await parcel();
    await captured(sub);
    expect(await listed(sub)).toBe(true);

    const first = await recordParcelTax({ prisma, transactions: client, logger }, sub);
    expect(first).toEqual({ status: 'recorded', sale: true, reversals: 0 });
    expect(calls).toEqual([expect.objectContaining({ op: 'sale', key: `tax-sale:${sub}` })]);
    const call = calls[0];
    expect(call?.op === 'sale' ? call.params : null).toEqual({
      calculation: expect.stringMatching(/^taxcalc_it_/),
      reference: sub,
    });
    const [sale] = await rows(sub);
    expect(sale).toMatchObject({ kind: 'sale', reference: sub, amountTaxMinor: 709n });
    expect(await listed(sub)).toBe(false);

    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'up_to_date',
    });
    expect(calls).toHaveLength(1);
  });

  it('records a COD parcel once the cash is collected', async () => {
    const { client } = fakeStripe();
    const sub = await parcel({ method: 'cod' });
    const staff = await prisma.account.create({
      data: { email: `itest-tax-${randomUUID()}@shopnetic.test`, plane: 'staff' },
    });
    await prisma.cashCollection.create({
      data: { subOrderId: sub, staffAccountId: staff.id, amountMinor: 9308n },
    });
    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toMatchObject({
      status: 'recorded',
      sale: true,
    });
  });

  it('records a COD parcel the wallet paid in full: no cash row, the sale at delivery (RV-7)', async () => {
    const sub = await parcel({ method: 'cod' });
    const { client } = fakeStripe();
    const ctx = { prisma, transactions: client, logger };
    expect(await recordParcelTax(ctx, sub)).toEqual({ status: 'not_due' });
    const amounts = { itemsMinor: 8000n, shippingMinor: 599n, taxMinor: 709n, totalMinor: 9308n };
    await prisma.$transaction((tx) =>
      postJournal(
        tx,
        codSaleJournal({ subOrderId: sub, sellerId: randomUUID() }, amounts, randomUUID(), 9308n),
      ),
    );
    const due = await findTaxRecordCandidates(prisma, 100_000);
    expect(due.map((c) => c.subOrderId)).toContain(sub);
    expect(await recordParcelTax(ctx, sub)).toMatchObject({ status: 'recorded', sale: true });
  });

  it('lost chargeback of a card + wallet parcel → only the card part goes back (RV-8)', async () => {
    const sub = await parcel();
    await captured(sub);
    const cbId = await lostChargeback(sub, 4654n);
    const { client, calls } = fakeStripe();
    await recordParcelTax({ prisma, transactions: client, logger }, sub);
    expect(calls.find((c) => c.op === 'reversal')?.params).toMatchObject({
      mode: 'partial',
      reference: cbId,
      flat_amount: -4654,
    });
    const row = await prisma.taxTransaction.findFirstOrThrow({ where: { reference: cbId } });
    expect(row.amountTaxMinor).toBe(-354n);
  });

  it('full refund → full reversal; a later lost chargeback has nothing left (TX-T14)', async () => {
    const { client, calls } = fakeStripe();
    const sub = await parcel();
    const auth = await captured(sub);
    await recordParcelTax({ prisma, transactions: client, logger }, sub);
    const refundId = await refunded(sub, auth, 'full');
    expect(await listed(sub)).toBe(true);

    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'recorded',
      sale: false,
      reversals: 1,
    });
    const reversal = calls.find((c) => c.op === 'reversal');
    expect(reversal?.key).toBe(`tax-reversal:${refundId}`);
    expect(reversal?.op === 'reversal' ? reversal.params : null).toMatchObject({
      mode: 'full',
      reference: refundId,
    });
    expect((await rows(sub)).map((r) => [r.kind, r.amountTaxMinor])).toEqual([
      ['sale', 709n],
      ['reversal', -709n],
    ]);

    await lostChargeback(sub);
    expect(await listed(sub)).toBe(false);
    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'up_to_date',
    });
  });

  it('refused at the door → lines only, shipping tax kept; lost chargeback → the shipping', async () => {
    const { client, calls } = fakeStripe();
    const sub = await parcel();
    const auth = await captured(sub);
    const refundId = await refunded(sub, auth, 'buyer_refused');

    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'recorded',
      sale: true,
      reversals: 1,
    });
    const items = calls.find((c) => c.op === 'reversal');
    expect(items?.op === 'reversal' ? items.params : null).toMatchObject({
      mode: 'partial',
      reference: refundId,
      line_items: [
        { reference: 'line-1', amount: -4000, amount_tax: -329 },
        { reference: 'line-2', amount: -4000, amount_tax: -330 },
      ],
    });
    expect(items?.op === 'reversal' ? items.params.shipping_cost : 'x').toBeUndefined();

    const cbId = await lostChargeback(sub);
    expect(await listed(sub)).toBe(true);
    await recordParcelTax({ prisma, transactions: client, logger }, sub);
    const shipping = calls.filter((c) => c.op === 'reversal')[1];
    expect(shipping?.op === 'reversal' ? shipping.params : null).toMatchObject({
      mode: 'partial',
      reference: cbId,
      shipping_cost: { amount: -599, amount_tax: -50 },
    });
    expect((await rows(sub)).map((r) => r.amountTaxMinor)).toEqual([709n, -659n, -50n]);
    expect(await listed(sub)).toBe(false);
  });

  it('Stripe refuses a second transaction → issue for admin, no more tries', async () => {
    const refused = new Stripe.errors.StripeInvalidRequestError({
      type: 'invalid_request_error',
      message: 'You already created tax transaction tax_1 from tax calculation taxcalc_1.',
    });
    const { client } = fakeStripe({ failSale: refused });
    const sub = await parcel();
    await captured(sub);
    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'refused',
      kind: 'tax_not_recorded',
    });
    const issues = await prisma.reconciliationIssue.findMany({ where: { ourRef: sub } });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.note).toMatch(new RegExp(`^${TAX_RECORD_REFUSED}`));
    expect(issues[0]?.expectedMinor).toBe(709n);
    expect(issues[0]?.providerRef).toMatch(/^taxcalc_it_/);
    expect(await listed(sub)).toBe(false);
    // Resolving overwrites the note; the parcel stays with admin.
    await prisma.reconciliationIssue.update({
      where: { id: issues[0]!.id },
      data: { resolvedAt: new Date(), note: 'Recorded by hand in Stripe' },
    });
    expect(await listed(sub)).toBe(false);
    // A second refusal does not open a second issue.
    await recordParcelTax({ prisma, transactions: client, logger }, sub);
    expect(await prisma.reconciliationIssue.count({ where: { ourRef: sub } })).toBe(1);
  });

  it('an expired calculation gets its own issue kind', async () => {
    const expired = new Stripe.errors.StripeInvalidRequestError({
      type: 'invalid_request_error',
      message: 'The tax calculation has expired.',
    });
    const { client } = fakeStripe({ failSale: expired });
    const sub = await parcel();
    await captured(sub);
    expect(await recordParcelTax({ prisma, transactions: client, logger }, sub)).toEqual({
      status: 'refused',
      kind: 'tax_calculation_expired',
    });
    expect(await listed(sub)).toBe(false);
  });

  it('Stripe down or a bad key → throws for a retry, nothing written, still listed', async () => {
    for (const err of [
      new Stripe.errors.StripeAPIError({ type: 'api_error', message: '500' }),
      new Stripe.errors.StripeAuthenticationError({
        type: 'authentication_error',
        message: 'Invalid API Key provided',
      }),
    ]) {
      const { client } = fakeStripe({ failSale: err });
      const sub = await parcel();
      await captured(sub);
      await expect(recordParcelTax({ prisma, transactions: client, logger }, sub)).rejects.toBe(
        err,
      );
      expect(await rows(sub)).toHaveLength(0);
      expect(await prisma.reconciliationIssue.count({ where: { ourRef: sub } })).toBe(0);
      expect(await listed(sub)).toBe(true);
    }
  });
});
