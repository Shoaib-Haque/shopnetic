import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getPrismaClient, type PrismaClient } from '@shopnetic/db';
import { REALTIME_GATEWAY_CHANNEL } from '@shopnetic/contracts';
import { DomainEvent } from '@shopnetic/events';
import {
  StripePaymentProvider,
  commissionJournal,
  postJournal,
  releaseJournal,
  saleJournal,
  type PaymentProviderRegistry,
  type StripeClient,
} from '@shopnetic/payments';
import { sweepEscrowRelease } from '../orders/escrow-release-sweeper.js';
import { processStripeEvent } from './stripe-events-processor.js';

const dbUrl = process.env['DATABASE_URL'];
const runDb = Boolean(
  dbUrl && (process.env['CI'] === 'true' || new URL(dbUrl).pathname.includes('scratch')),
);

describe.skipIf(!runDb)('Stripe Events Processor & Chargebacks (integration)', () => {
  let prisma: PrismaClient;
  let sellerId: string;
  let buyerId: string;
  let productId: string;
  let variantId: string;
  let offerId: string;
  let stockId: string;

  beforeAll(async () => {
    prisma = getPrismaClient();
    const stamp = randomUUID().slice(0, 8);

    const cat = await prisma.category.create({
      data: { slug: `cb-cat-${stamp}`, nameI18n: { en: `CB Cat ${stamp}` } },
    });
    const prod = await prisma.product.create({
      data: {
        titleI18n: { en: 'CB Tee' },
        slug: `cb-prod-${stamp}`,
        currency: 'USD',
        status: 'active',
        categoryId: cat.id,
      },
    });
    productId = prod.id;
    const variant = await prisma.variant.create({
      data: {
        productId,
        skuCode: `CBSKU-${stamp}`,
        comboSignature: `CBCOMBO-${stamp}`,
        status: 'active',
      },
    });
    variantId = variant.id;

    const sellerAcc = await prisma.account.create({
      data: {
        email: `cb-seller-${stamp}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId: sellerAcc.id,
        legalName: 'CB Seller LLC',
        country: 'US',
        status: 'approved',
        shop: { create: { displayName: 'CB Shop', slug: `cb-shop-${stamp}` } },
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
        condition: 'new',
      },
    });
    offerId = offer.id;
    const stock = await prisma.stock.create({
      data: { offerId, warehouseId: wh.id, onHand: 50 },
    });
    stockId = stock.id;

    const buyer = await prisma.account.create({
      data: {
        email: `cb-buyer-${stamp}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    buyerId = buyer.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function seedCapturedParcel(opts: {
    chargeRef: string;
    piRef: string;
    released?: boolean;
    deliveredDaysAgo?: number;
  }): Promise<{ orderId: string; subOrderId: string; captureId: string }> {
    const sessionId = randomUUID();
    const deliveredAt = new Date(Date.now() - (opts.deliveredDaysAgo ?? 10) * 24 * 60 * 60 * 1000);
    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-CB-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyerId,
        checkoutSessionId: sessionId,
        idempotencyKey: randomUUID(),
        status: 'delivered',
        paymentMethodType: 'card',
        shippingAddress: {
          fullName: 'Buyer',
          phone: '+15550100',
          line1: '1 Main',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        itemsSubtotalMinor: 1999n,
        shippingTotalMinor: 499n,
        taxTotalMinor: 206n,
        grandTotalMinor: 2704n,
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'CB Shop',
            status: 'delivered',
            itemsSubtotalMinor: 1999n,
            shippingMinor: 499n,
            taxMinor: 206n,
            totalMinor: 2704n,
            commissionBps: 1000,
            commissionMinor: 200n,
            shipBy: new Date(deliveredAt.getTime() - 48 * 60 * 60 * 1000),
            deliveredAt,
            lines: {
              create: {
                offerId,
                variantId,
                productId,
                titleSnapshot: { en: 'CB Tee' },
                qty: 1,
                unitPriceMinor: 1999n,
                lineTotalMinor: 1999n,
                taxMinor: 206n,
              },
            },
          },
        },
      },
      include: { subOrders: true },
    });
    const subOrderId = order.subOrders[0]?.id ?? '';
    await prisma.stockReservation.create({
      data: { sessionId, stockId, offerId, qty: 1, status: 'committed', expiresAt: new Date() },
    });

    const auth = await prisma.paymentAuthorization.create({
      data: {
        subOrderId,
        provider: 'stripe',
        providerRef: opts.piRef,
        amountMinor: 2704n,
        status: 'captured',
      },
    });
    const capture = await prisma.paymentCapture.create({
      data: {
        authorizationId: auth.id,
        subOrderId,
        providerRef: opts.piRef,
        chargeRef: opts.chargeRef,
        amountMinor: 2704n,
        status: 'succeeded',
        idempotencyKey: randomUUID(),
      },
    });

    const parcel = { subOrderId, sellerId };
    const amounts = {
      itemsMinor: 1999n,
      shippingMinor: 499n,
      taxMinor: 206n,
      totalMinor: 2704n,
    };
    await prisma.$transaction(async (tx) => {
      await postJournal(tx, saleJournal(parcel, amounts));
      const comm = commissionJournal(parcel, amounts, 200n);
      if (comm) await postJournal(tx, comm);
      if (opts.released) {
        const rel = releaseJournal(parcel, amounts, 200n);
        if (rel) await postJournal(tx, rel);
      }
    });

    return { orderId: order.id, subOrderId, captureId: capture.id };
  }

  function makeProviders(overrides: {
    chargeRetrieve?: (id: string) => Promise<Stripe.Charge>;
    disputeRetrieve?: (id: string) => Promise<Stripe.Dispute>;
  }): PaymentProviderRegistry {
    const client: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn() },
      ...(overrides.chargeRetrieve ? { charges: { retrieve: overrides.chargeRetrieve } } : {}),
      ...(overrides.disputeRetrieve ? { disputes: { retrieve: overrides.disputeRetrieve } } : {}),
    };
    const stripe = new StripePaymentProvider(client);
    return {
      primary: 'stripe',
      stripe,
      defaultProvider: () => stripe,
      for: () => stripe,
    };
  }

  it('charge.updated backfills fee once; payment_intent.canceled expires authorized only; unknown/account.updated mark processed', async () => {
    const chRef = `ch_fee_${randomUUID().slice(0, 6)}`;
    const piCap = `pi_cap_${randomUUID().slice(0, 6)}`;
    const { captureId } = await seedCapturedParcel({
      chargeRef: chRef,
      piRef: piCap,
      deliveredDaysAgo: 1,
    });

    const piAuth = `pi_auth_${randomUUID().slice(0, 6)}`;
    const piVoided = `pi_void_${randomUUID().slice(0, 6)}`;
    const ord = await prisma.order.create({
      data: {
        orderNumber: `SN-CA-${randomUUID().slice(0, 8).toUpperCase()}`,
        accountId: buyerId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        status: 'placed',
        paymentMethodType: 'card',
        shippingAddress: {
          fullName: 'B',
          phone: '1',
          line1: '1',
          city: 'A',
          state: 'TX',
          postalCode: '78701',
          country: 'US',
        },
        itemsSubtotalMinor: 1000n,
        shippingTotalMinor: 0n,
        taxTotalMinor: 0n,
        grandTotalMinor: 1000n,
        subOrders: {
          create: [
            {
              sellerId,
              sellerNameSnapshot: 'CB Shop',
              status: 'pending',
              itemsSubtotalMinor: 1000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 1000n,
              commissionBps: 1000,
              commissionMinor: 100n,
            },
            {
              sellerId,
              sellerNameSnapshot: 'CB Shop',
              status: 'cancelled',
              itemsSubtotalMinor: 1000n,
              shippingMinor: 0n,
              taxMinor: 0n,
              totalMinor: 1000n,
              commissionBps: 1000,
              commissionMinor: 100n,
            },
          ],
        },
      },
      include: { subOrders: true },
    });
    const subA = ord.subOrders[0]?.id ?? '';
    const subB = ord.subOrders[1]?.id ?? '';
    await prisma.paymentAuthorization.createMany({
      data: [
        {
          subOrderId: subA,
          provider: 'stripe',
          providerRef: piAuth,
          amountMinor: 1000n,
          status: 'authorized',
        },
        {
          subOrderId: subB,
          provider: 'stripe',
          providerRef: piVoided,
          amountMinor: 1000n,
          status: 'voided',
        },
      ],
    });

    const providers = makeProviders({
      chargeRetrieve: vi.fn(
        async () =>
          ({
            id: chRef,
            balance_transaction: { fee: 109, net: 2595 },
          }) as Stripe.Charge,
      ),
    });

    const ev1 = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_ch_${randomUUID().slice(0, 6)}`,
        type: 'charge.updated',
        livemode: false,
        payload: { id: 'evt', data: { object: { id: chRef } } },
      },
    });
    await processStripeEvent({ prisma, paymentProviders: providers, providerEventId: ev1.id });
    const ev2 = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_ch2_${randomUUID().slice(0, 6)}`,
        type: 'charge.updated',
        livemode: false,
        payload: { id: 'evt2', data: { object: { id: chRef } } },
      },
    });
    await processStripeEvent({ prisma, paymentProviders: providers, providerEventId: ev2.id });

    const feeCount = await prisma.ledgerJournal.count({
      where: { type: 'card_fee', refType: 'capture', refId: captureId },
    });
    expect(feeCount).toBe(1);

    // payment_intent.canceled
    const evCancelAuth = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_ca_${randomUUID().slice(0, 6)}`,
        type: 'payment_intent.canceled',
        livemode: false,
        payload: { id: 'evt_ca', data: { object: { id: piAuth } } },
      },
    });
    const evCancelVoid = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_cv_${randomUUID().slice(0, 6)}`,
        type: 'payment_intent.canceled',
        livemode: false,
        payload: { id: 'evt_cv', data: { object: { id: piVoided } } },
      },
    });
    await processStripeEvent({ prisma, providerEventId: evCancelAuth.id });
    await processStripeEvent({ prisma, providerEventId: evCancelVoid.id });

    expect(
      (await prisma.paymentAuthorization.findFirstOrThrow({ where: { providerRef: piAuth } }))
        .status,
    ).toBe('expired');
    await prisma.subOrder.update({ where: { id: subA }, data: { status: 'cancelled' } });
    expect(
      (await prisma.paymentAuthorization.findFirstOrThrow({ where: { providerRef: piVoided } }))
        .status,
    ).toBe('voided');

    // account.updated + unknown event type
    const evAcct = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_acct_${randomUUID().slice(0, 6)}`,
        type: 'account.updated',
        livemode: false,
        payload: { id: 'evt_acct', data: { object: { id: 'acct_1' } } },
      },
    });
    const evUnknown = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_unk_${randomUUID().slice(0, 6)}`,
        type: 'customer.subscription.created',
        livemode: false,
        payload: { id: 'evt_unk', data: { object: { id: 'sub_1' } } },
      },
    });
    await processStripeEvent({ prisma, providerEventId: evAcct.id });
    await processStripeEvent({ prisma, providerEventId: evUnknown.id });
    expect(
      (await prisma.providerEvent.findUniqueOrThrow({ where: { id: evAcct.id } })).processedAt,
    ).not.toBeNull();
    expect(
      (await prisma.providerEvent.findUniqueOrThrow({ where: { id: evUnknown.id } })).processedAt,
    ).not.toBeNull();
  });

  it('chargeback opened -> row + journal + admin bell + freezes escrow; won returns funds', async () => {
    const chRef = `ch_won_${randomUUID().slice(0, 6)}`;
    const dpRef = `dp_won_${randomUUID().slice(0, 6)}`;
    const { subOrderId } = await seedCapturedParcel({
      chargeRef: chRef,
      piRef: `pi_won_${randomUUID().slice(0, 6)}`,
      released: false,
    });

    let status: 'needs_response' | 'won' = 'needs_response';
    let bts: Array<{ amount: number; fee: number }> = [{ amount: -2704, fee: 1500 }];

    const providers = makeProviders({
      disputeRetrieve: vi.fn(
        async () =>
          ({
            id: dpRef,
            charge: chRef,
            amount: 2704,
            reason: 'fraudulent',
            status,
            created: Math.floor(Date.now() / 1000),
            evidence_details: { due_by: Math.floor(Date.now() / 1000) + 86400 },
            balance_transactions: bts,
          }) as Stripe.Dispute,
      ),
    });

    const published: Array<{ channel: string; message: string }> = [];
    const pubRedis = {
      publish: vi.fn(async (channel: string, message: string) => {
        published.push({ channel, message });
        return 1;
      }),
    };

    const evOpen = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_dp_open_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.created',
        livemode: false,
        payload: { id: 'evt_open', data: { object: { id: dpRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evOpen.id,
    });

    // Re-running same event is a no-op (processedAt already set)
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evOpen.id,
    });

    // Subsequent charge.dispute.funds_withdrawn / updated event is idempotent and does not throw JOURNAL_CONFLICT
    const evFundsWithdrawn = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_dp_fw_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.funds_withdrawn',
        livemode: false,
        payload: { id: 'evt_fw', data: { object: { id: dpRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evFundsWithdrawn.id,
    });

    const cb = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dpRef } });
    expect(cb.subOrderId).toBe(subOrderId);
    expect(cb.amountMinor).toBe(2704n);
    expect(cb.feeMinor).toBe(1500n);
    expect(cb.closedAt).toBeNull();
    expect(
      published.some(
        (p) =>
          p.channel === REALTIME_GATEWAY_CHANNEL &&
          p.message.includes(DomainEvent.PAYMENT_CHARGEBACK_OPENED),
      ),
    ).toBe(true);

    // Escrow sweeper must skip this parcel while chargeback is open
    await sweepEscrowRelease({
      prisma,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    expect(
      await prisma.ledgerJournal.findFirst({
        where: { type: 'release', refType: 'sub_order', refId: subOrderId },
      }),
    ).toBeNull();

    // Dispute won
    status = 'won';
    bts = [
      { amount: -2704, fee: 1500 },
      { amount: 2704, fee: -1500 },
    ];
    const evWon = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_dp_won_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.closed',
        livemode: false,
        payload: { id: 'evt_won', data: { object: { id: dpRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evWon.id,
    });

    const cbClosed = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dpRef } });
    expect(cbClosed.outcome).toBe('won');
    expect(cbClosed.closedAt).not.toBeNull();

    const cbEntries = await prisma.ledgerEntry.findMany({
      where: { journal: { refType: 'chargeback', refId: cb.id } },
      include: { account: true },
    });
    const netByCode = new Map<string, bigint>();
    for (const e of cbEntries) {
      netByCode.set(
        e.account.code,
        (netByCode.get(e.account.code) ?? 0n) + e.debitMinor - e.creditMinor,
      );
    }
    expect(netByCode.get('chargeback_hold')).toBe(0n);
    expect(netByCode.get('dispute_fee_expense')).toBe(0n);
    expect(netByCode.get('gateway_clearing')).toBe(0n);
  });

  it('bank inquiry: no money is booked; closed frees the parcel; a real dispute is booked (RV-18)', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    async function kit() {
      const ch = `ch_inq_${randomUUID().slice(0, 6)}`;
      const dp = `dp_inq_${randomUUID().slice(0, 6)}`;
      const { subOrderId } = await seedCapturedParcel({
        chargeRef: ch,
        piRef: `pi_inq_${randomUUID().slice(0, 6)}`,
        released: false,
      });
      const published: string[] = [];
      const pubRedis = { publish: async (_c: string, m: string) => published.push(m) };
      const send = async (status: Stripe.Dispute['status'], taken = false) => {
        const ev = await prisma.providerEvent.create({
          data: {
            eventRef: `evt_inq_${randomUUID().slice(0, 12)}`,
            type: 'charge.dispute.updated',
            livemode: false,
            payload: { id: 'evt_inq', data: { object: { id: dp } } },
          },
        });
        await processStripeEvent({
          prisma,
          pubRedis,
          providerEventId: ev.id,
          paymentProviders: makeProviders({
            disputeRetrieve: async () =>
              ({
                id: dp,
                charge: ch,
                amount: 2704,
                reason: 'general',
                status,
                created: Math.floor(Date.now() / 1000),
                balance_transactions: taken ? [{ amount: -2704, fee: 1500 }] : [],
              }) as Partial<Stripe.Dispute> as Stripe.Dispute,
          }),
        });
        return prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dp } });
      };
      const journals = async (id: string) =>
        (await prisma.ledgerJournal.findMany({ where: { refId: id } })).map((j) => j.type).sort();
      const isReleased = async () => {
        await sweepEscrowRelease({ prisma, logger });
        return (await journals(subOrderId)).includes('release');
      };
      return { send, journals, isReleased, published };
    }

    const a = await kit();
    const open = await a.send('warning_needs_response');
    expect(open.closedAt).toBeNull();
    expect(await a.journals(open.id)).toEqual([]);
    expect(a.published.some((m) => m.includes('Bank inquiry'))).toBe(true);
    expect(await a.isReleased()).toBe(false);
    const closed = await a.send('warning_closed');
    expect(closed).toMatchObject({ outcome: null, closedAt: expect.any(Date) });
    expect(await a.journals(open.id)).toEqual([]);
    expect(await a.isReleased()).toBe(true);

    const b = await kit();
    await b.send('warning_needs_response');
    const real = await b.send('needs_response', true);
    expect(real).toMatchObject({ closedAt: null, feeMinor: 1500n });
    expect(await b.journals(real.id)).toEqual(['chargeback_opened']);
    expect(
      b.published.some(
        (m) => m.includes('"Chargeback: general') || m.includes('Chargeback: general'),
      ),
    ).toBe(true);
    expect(await b.isReleased()).toBe(false);
  });

  it('chargeback lost: clears chargeback_hold, uses escrow when unreleased, seller_receivable when released', async () => {
    // 1) In escrow + out-of-order (closed event arrives first!)
    const ch1 = `ch_l1_${randomUUID().slice(0, 6)}`;
    const dp1 = `dp_l1_${randomUUID().slice(0, 6)}`;
    const p1Lost = await seedCapturedParcel({
      chargeRef: ch1,
      piRef: `pi_l1_${randomUUID().slice(0, 6)}`,
      released: false,
      deliveredDaysAgo: 10,
    });
    const p1Providers = makeProviders({
      disputeRetrieve: vi.fn(
        async () =>
          ({
            id: dp1,
            charge: ch1,
            amount: 2704,
            reason: 'general',
            status: 'lost',
            created: Math.floor(Date.now() / 1000),
            balance_transactions: [{ amount: -2704, fee: 1500 }],
          }) as Stripe.Dispute,
      ),
    });

    const evClosedFirst = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_ooo_closed_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.closed',
        livemode: false,
        payload: { id: 'evt_ooo_c', data: { object: { id: dp1 } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: p1Providers,
      providerEventId: evClosedFirst.id,
    });
    const evCreatedLater = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_ooo_created_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.created',
        livemode: false,
        payload: { id: 'evt_ooo_o', data: { object: { id: dp1 } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: p1Providers,
      providerEventId: evCreatedLater.id,
    });

    const cb1 = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dp1 } });
    expect(
      await prisma.ledgerJournal.count({
        where: { type: 'chargeback_opened', refType: 'chargeback', refId: cb1.id },
      }),
    ).toBe(1);
    expect(
      await prisma.ledgerJournal.count({
        where: { type: 'chargeback_lost', refType: 'chargeback', refId: cb1.id },
      }),
    ).toBe(1);
    const lostLines1 = await prisma.ledgerEntry.findMany({
      where: { journal: { type: 'chargeback_lost', refType: 'chargeback', refId: cb1.id } },
      include: { account: true },
    });
    expect(
      lostLines1.some((l) => l.account.code === 'chargeback_hold' && l.creditMinor === 2704n),
    ).toBe(true);
    expect(
      lostLines1.some((l) => l.account.code === `escrow:${sellerId}` && l.debitMinor === 1799n),
    ).toBe(true);

    // H1: lost in escrow + delivered 10 days ago -> sweepEscrowRelease MUST NOT release it
    await sweepEscrowRelease({
      prisma,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    expect(
      await prisma.ledgerJournal.findFirst({
        where: { type: 'release', refType: 'sub_order', refId: p1Lost.subOrderId },
      }),
    ).toBeNull();

    // H1 & L5: later charge.dispute.updated on already-lost dispute -> processed, closedAt preserved, still 1 lost journal
    const evUpdatedAfterLoss = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_after_loss_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.updated',
        livemode: false,
        payload: { id: 'evt_after_loss', data: { object: { id: dp1 } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: p1Providers,
      providerEventId: evUpdatedAfterLoss.id,
      now: new Date(Date.now() + 60_000),
    });
    expect(
      await prisma.ledgerJournal.count({
        where: { type: 'chargeback_lost', refType: 'chargeback', refId: cb1.id },
      }),
    ).toBe(1);
    const cb1After = await prisma.chargeback.findUniqueOrThrow({ where: { id: cb1.id } });
    expect(cb1After.closedAt?.getTime()).toBe(cb1.closedAt?.getTime());

    // 2) Already released -> seller_receivable:{seller}
    const ch2 = `ch_l2_${randomUUID().slice(0, 6)}`;
    const dp2 = `dp_l2_${randomUUID().slice(0, 6)}`;
    await seedCapturedParcel({
      chargeRef: ch2,
      piRef: `pi_l2_${randomUUID().slice(0, 6)}`,
      released: true,
    });
    const p2Providers = makeProviders({
      disputeRetrieve: vi.fn(
        async () =>
          ({
            id: dp2,
            charge: ch2,
            amount: 2704,
            reason: 'general',
            status: 'lost',
            created: Math.floor(Date.now() / 1000),
            balance_transactions: [{ amount: -2704, fee: 1500 }],
          }) as Stripe.Dispute,
      ),
    });
    const evReleasedLost = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_rel_lost_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.closed',
        livemode: false,
        payload: { id: 'evt_rel', data: { object: { id: dp2 } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: p2Providers,
      providerEventId: evReleasedLost.id,
    });

    const cb2 = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dp2 } });
    const lostLines2 = await prisma.ledgerEntry.findMany({
      where: { journal: { type: 'chargeback_lost', refType: 'chargeback', refId: cb2.id } },
      include: { account: true },
    });
    expect(
      lostLines2.some(
        (l) => l.account.code === `seller_receivable:${sellerId}` && l.debitMinor === 1799n,
      ),
    ).toBe(true);
    expect(
      lostLines2.some((l) => l.account.code === 'chargeback_hold' && l.creditMinor === 2704n),
    ).toBe(true);
  });

  it('lost chargeback of a card + wallet parcel: the seller gets the wallet share (RV-8)', async () => {
    const ch = `ch_w_${randomUUID().slice(0, 6)}`;
    const dp = `dp_w_${randomUUID().slice(0, 6)}`;
    const { subOrderId } = await seedCapturedParcel({
      chargeRef: ch,
      piRef: `pi_w_${randomUUID().slice(0, 6)}`,
      released: false,
    });
    await prisma.subOrder.update({ where: { id: subOrderId }, data: { walletPaidMinor: 704n } });
    await prisma.paymentCapture.update({ where: { subOrderId }, data: { amountMinor: 2000n } });
    const ev = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_w_${randomUUID().slice(0, 12)}`,
        type: 'charge.dispute.closed',
        livemode: false,
        payload: { id: 'evt_w', data: { object: { id: dp } } },
      },
    });
    await processStripeEvent({
      prisma,
      providerEventId: ev.id,
      paymentProviders: makeProviders({
        disputeRetrieve: async () =>
          ({
            id: dp,
            charge: ch,
            amount: 2000,
            reason: 'fraudulent',
            status: 'lost',
            created: Math.floor(Date.now() / 1000),
            balance_transactions: [{ amount: -2000, fee: 1500 }],
          }) as Partial<Stripe.Dispute> as Stripe.Dispute,
      }),
    });
    const cb = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dp } });
    const sums = await prisma.ledgerEntry.aggregate({
      where: { account: { code: 'chargeback_hold' }, journal: { refId: cb.id } },
      _sum: { debitMinor: true, creditMinor: true },
    });
    expect(sums._sum.debitMinor).toBe(2000n);
    expect(sums._sum.creditMinor).toBe(2000n);

    const sweep = () =>
      sweepEscrowRelease({ prisma, logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } });
    await sweep();
    await sweep();
    const released = await prisma.ledgerEntry.findMany({
      where: {
        account: { code: `seller_available:${sellerId}` },
        journal: { type: 'release', refId: subOrderId },
      },
    });
    // $17.99 for the seller, $13.32 of it went back with the card part.
    expect(released.map((l) => l.creditMinor)).toEqual([467n]);
  });

  it('partial dispute amount records chargeback row, posts NO journal, warns RECON_DISPUTE_PARTIAL', async () => {
    const chPart = `ch_part_${randomUUID().slice(0, 6)}`;
    const dpPart = `dp_part_${randomUUID().slice(0, 6)}`;
    await seedCapturedParcel({
      chargeRef: chPart,
      piRef: `pi_part_${randomUUID().slice(0, 6)}`,
    });
    const providers = makeProviders({
      disputeRetrieve: vi.fn(
        async () =>
          ({
            id: dpPart,
            charge: chPart,
            amount: 1200,
            reason: 'fraudulent',
            status: 'needs_response',
            created: Math.floor(Date.now() / 1000),
            balance_transactions: [{ amount: -1200, fee: 1500 }],
          }) as Stripe.Dispute,
      ),
    });

    const warnSpy = vi.fn();
    const evPart = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_part_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.created',
        livemode: false,
        payload: { id: 'evt_part', data: { object: { id: dpPart } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      logger: { info: vi.fn(), warn: warnSpy, error: vi.fn() },
      providerEventId: evPart.id,
    });

    const cb = await prisma.chargeback.findUniqueOrThrow({ where: { disputeRef: dpPart } });
    expect(cb.amountMinor).toBe(1200n);
    expect(
      await prisma.ledgerJournal.count({
        where: { type: 'chargeback_opened', refType: 'chargeback', refId: cb.id },
      }),
    ).toBe(0);
    expect(warnSpy).toHaveBeenCalled();
    const evAfter = await prisma.providerEvent.findUniqueOrThrow({ where: { id: evPart.id } });
    expect(evAfter.error).toContain('RECON_DISPUTE_PARTIAL');
    expect(
      await prisma.reconciliationIssue.findMany({
        where: { kind: 'partial_dispute', providerRef: dpPart },
      }),
    ).toHaveLength(1);
  });

  it('M3 & M4: unmatched dispute + refund.failed set RECON_ codes on rows and emit admin bell once per (code, objectId)', async () => {
    const dpUnmatched = `dp_unmatched_${randomUUID().slice(0, 6)}`;
    const rfFailed = `re_failed_${randomUUID().slice(0, 6)}`;
    const providers = makeProviders({
      disputeRetrieve: vi.fn(
        async () =>
          ({
            id: dpUnmatched,
            object: 'dispute',
            currency: 'usd',
            charge: `ch_missing_${randomUUID().slice(0, 6)}`,
            amount: 1500,
            reason: 'fraudulent',
            status: 'needs_response',
            created: Math.floor(Date.now() / 1000),
            balance_transactions: [] as Stripe.BalanceTransaction[],
          }) as Stripe.Dispute,
      ),
    });
    const published: Array<{ channel: string; message: string }> = [];
    const pubRedis = {
      publish: vi.fn(async (channel: string, message: string) => {
        published.push({ channel, message });
        return 1;
      }),
    };

    const evUn1 = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_un1_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.created',
        livemode: false,
        payload: { id: 'evt_un1', data: { object: { id: dpUnmatched } } },
      },
    });
    const evUn2 = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_un2_${randomUUID().slice(0, 6)}`,
        type: 'charge.dispute.funds_withdrawn',
        livemode: false,
        payload: { id: 'evt_un2', data: { object: { id: dpUnmatched } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evUn1.id,
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evUn2.id,
    });

    expect(await prisma.chargeback.findUnique({ where: { disputeRef: dpUnmatched } })).toBeNull();
    expect((await prisma.providerEvent.findUniqueOrThrow({ where: { id: evUn1.id } })).error).toBe(
      `RECON_DISPUTE_UNMATCHED:${dpUnmatched}`,
    );
    expect((await prisma.providerEvent.findUniqueOrThrow({ where: { id: evUn2.id } })).error).toBe(
      `RECON_DISPUTE_UNMATCHED:${dpUnmatched}`,
    );
    const unmatchedAlerts = published.filter((p) => p.message.includes(dpUnmatched));
    expect(unmatchedAlerts).toHaveLength(1);
    expect(
      await prisma.reconciliationIssue.findMany({
        where: { kind: 'missing_here', providerRef: dpUnmatched },
      }),
    ).toHaveLength(1);

    // refund.failed
    const evRf = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_rf_${randomUUID().slice(0, 6)}`,
        type: 'refund.failed',
        livemode: false,
        payload: { id: 'evt_rf', data: { object: { id: rfFailed } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      pubRedis,
      providerEventId: evRf.id,
    });
    expect((await prisma.providerEvent.findUniqueOrThrow({ where: { id: evRf.id } })).error).toBe(
      `RECON_REFUND_FAILED:${rfFailed}`,
    );
    const rfAlerts = published.filter((p) => p.message.includes(rfFailed));
    expect(rfAlerts).toHaveLength(1);
    expect(
      await prisma.reconciliationIssue.findMany({
        where: { kind: 'refund_failed', providerRef: rfFailed },
      }),
    ).toHaveLength(1);
  });

  it('S4 account.updated re-reads account, dedupes requirements, preserves seller.updated_at, and ignores unknown account refs cleanly', async () => {
    const accountId = randomUUID();
    const sellerId = randomUUID();
    const acctRef = `acct_evt_${randomUUID().slice(0, 8)}`;

    await prisma.account.create({
      data: {
        id: accountId,
        email: `s4-evt-${accountId.slice(0, 8)}@shopnetic.test`,
        plane: 'marketplace',
        status: 'active',
      },
    });
    const seller = await prisma.seller.create({
      data: {
        id: sellerId,
        accountId,
        legalName: 'S4 Webhook Co',
        type: 'business',
        country: 'US',
        status: 'approved',
        stripeAccountRef: acctRef,
      },
    });

    const retrieveAccount = vi
      .fn()
      .mockResolvedValueOnce({
        id: acctRef,
        details_submitted: true,
        payouts_enabled: false,
        capabilities: { card_payments: 'inactive', transfers: 'active' },
        requirements: {
          currently_due: ['external_account', 'individual.id_number'],
          past_due: ['external_account'],
          disabled_reason: 'requirements.past_due',
        },
      })
      .mockResolvedValueOnce({
        id: acctRef,
        details_submitted: true,
        payouts_enabled: true,
        capabilities: { card_payments: 'inactive', transfers: 'active' },
        requirements: { currently_due: [], past_due: [], disabled_reason: null },
      })
      .mockResolvedValue({
        id: acctRef,
        details_submitted: true,
        payouts_enabled: true,
        capabilities: { card_payments: 'active', transfers: 'active' },
        requirements: { currently_due: [], past_due: [], disabled_reason: null },
      });

    const stripeClient: StripeClient = {
      customers: { create: vi.fn(), del: vi.fn() },
      paymentMethods: { attach: vi.fn(), detach: vi.fn() },
      paymentIntents: { create: vi.fn(), retrieve: vi.fn(), capture: vi.fn(), cancel: vi.fn() },
      refunds: { create: vi.fn(), retrieve: vi.fn() },
      accounts: {
        create: vi.fn() as never,
        retrieve: retrieveAccount as never,
        createLoginLink: vi.fn() as never,
      },
      accountLinks: { create: vi.fn() as never },
    };
    const stripe = new StripePaymentProvider(stripeClient);
    const providers: PaymentProviderRegistry = {
      primary: 'stripe',
      stripe,
      defaultProvider: () => stripe,
      for: () => stripe,
    };

    const evKnown = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_acct_${randomUUID().slice(0, 6)}`,
        type: 'account.updated',
        accountRef: acctRef,
        livemode: false,
        payload: { id: 'evt_acct', data: { object: { id: acctRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      providerEventId: evKnown.id,
    });

    expect(retrieveAccount).toHaveBeenCalledWith(acctRef);
    const updatedSeller = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(updatedSeller.stripeDetailsSubmitted).toBe(true);
    expect(updatedSeller.stripePayoutsEnabled).toBe(false);
    expect(updatedSeller.stripeRequirementsDue).toEqual([
      'external_account',
      'individual.id_number',
    ]);
    expect(updatedSeller.stripeDisabledReason).toBe('requirements.past_due');
    expect(updatedSeller.stripeUpdatedAt).not.toBeNull();
    expect(updatedSeller.updatedAt.getTime()).toBe(seller.updatedAt.getTime());

    // card_payments inactive with payouts_enabled=true -> still not ready (N1)
    const evCardInactive = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_acct_cap_${randomUUID().slice(0, 6)}`,
        type: 'account.updated',
        accountRef: acctRef,
        livemode: false,
        payload: { id: 'evt_acct_cap', data: { object: { id: acctRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      providerEventId: evCardInactive.id,
    });
    const afterInactive = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterInactive.stripePayoutsEnabled).toBe(false);
    expect(afterInactive.updatedAt.getTime()).toBe(seller.updatedAt.getTime());

    // both card_payments and transfers active + payouts_enabled=true -> ready (N1)
    const evAllActive = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_acct_ok_${randomUUID().slice(0, 6)}`,
        type: 'account.updated',
        accountRef: acctRef,
        livemode: false,
        payload: { id: 'evt_acct_ok', data: { object: { id: acctRef } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      providerEventId: evAllActive.id,
    });
    const afterReady = await prisma.seller.findUniqueOrThrow({ where: { id: sellerId } });
    expect(afterReady.stripePayoutsEnabled).toBe(true);
    expect(afterReady.updatedAt.getTime()).toBe(seller.updatedAt.getTime());

    // Unknown accountRef -> processed cleanly
    const unknownAcct = `acct_unknown_${randomUUID().slice(0, 8)}`;
    const evUnknown = await prisma.providerEvent.create({
      data: {
        eventRef: `evt_acct_unk_${randomUUID().slice(0, 6)}`,
        type: 'account.updated',
        accountRef: unknownAcct,
        livemode: false,
        payload: { id: 'evt_acct_unk', data: { object: { id: unknownAcct } } },
      },
    });
    await processStripeEvent({
      prisma,
      paymentProviders: providers,
      providerEventId: evUnknown.id,
    });
    const processedUnknown = await prisma.providerEvent.findUniqueOrThrow({
      where: { id: evUnknown.id },
    });
    expect(processedUnknown.processedAt).not.toBeNull();
    expect(processedUnknown.error).toBeNull();
  });
});
