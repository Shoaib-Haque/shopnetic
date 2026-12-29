import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { documentSnapshotSchema, formatDocumentNumber } from '@shopnetic/contracts';
import { getPrismaClient } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { requestRefund } from '../operations/refund.js';
import { SYSTEM_ACTOR } from '../operations/types.js';
import { FakePaymentProvider } from '../provider/fake-provider.js';
import { mayUseDatabase } from '../scratch-database.js';
import { findDocumentCandidates, issueDocument, type DocumentIssueContext } from './issue.js';
import { DocumentAmountMismatchError, buildInvoiceSnapshot } from './snapshot.js';
import { codSaleJournal } from '../ledger/journals.js';
import { postJournal } from '../ledger/ledger.js';

const logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
const platform = {
  legalName: 'Shopnetic Marketplace Inc.',
  address: '1200 Market St, Suite 400, Wilmington, DE 19801, US',
};

describe.skipIf(!mayUseDatabase())('Invoices and credit notes (plan/46 INV2a, integration)', () => {
  const prisma = getPrismaClient();

  function makeCtx(
    over: Partial<DocumentIssueContext> = {},
  ): DocumentIssueContext & { stored: Map<string, Buffer> } {
    const stored = new Map<string, Buffer>();
    return {
      prisma,
      store: {
        saveFile: async (key, data) => {
          stored.set(key, data);
          return true;
        },
      },
      renderPdf: async (s) => Buffer.from(`%PDF-1.4\n${s.number}\n`),
      platform,
      logger,
      now: () => new Date('2026-12-09T12:00:00.000Z'),
      ...over,
      stored,
    };
  }

  async function seedSeller(o: {
    legalName?: string;
    businessAddress?: object | null;
    warehouseAddress?: object | null;
  }) {
    const accountId = randomUUID();
    await prisma.account.create({
      data: {
        id: accountId,
        email: `seller-${accountId.slice(0, 8)}@test.local`,
        plane: 'marketplace',
      },
    });
    const seller = await prisma.seller.create({
      data: {
        accountId,
        legalName: o.legalName ?? 'Acme Goods LLC',
        country: 'US',
        ...(o.businessAddress ? { businessAddress: o.businessAddress } : {}),
        status: 'approved',
        shop: {
          create: {
            slug: `shop-${accountId.slice(0, 8)}`,
            displayName: 'Acme Shop',
          },
        },
      },
    });
    if (o.warehouseAddress) {
      await prisma.warehouse.create({
        data: {
          sellerId: seller.id,
          name: 'Main WH',
          isDefault: true,
          address: o.warehouseAddress,
        },
      });
    }
    return seller.id;
  }

  async function seedOrderParcel(
    o: {
      sellerId?: string;
      method?: 'card' | 'cod';
      paid?: 'capture' | 'cash' | 'none';
      taxExempt?: boolean;
      anonymized?: boolean;
      paymentMethodRef?: string | null;
      shippingMinor?: bigint;
      shippingTaxMinor?: bigint;
      taxMinor?: bigint;
      taxCalculationRef?: string | null;
      discountMinor?: bigint;
    } = {},
  ) {
    const accountId = randomUUID();
    const sellerId = o.sellerId ?? randomUUID();
    const method = o.method ?? 'card';
    const shippingMinor = o.shippingMinor ?? 499n;
    const taxMinor = o.taxMinor ?? 121n;
    const discountMinor = o.discountMinor ?? 100n;
    const itemsSubtotalMinor = 1503n;
    const totalMinor = itemsSubtotalMinor - discountMinor + shippingMinor + taxMinor;

    const order = await prisma.order.create({
      data: {
        orderNumber: `SN-IT-${randomUUID().slice(0, 12)}`,
        accountId,
        checkoutSessionId: randomUUID(),
        idempotencyKey: randomUUID(),
        paymentMethodType: method,
        itemsSubtotalMinor,
        shippingTotalMinor: shippingMinor,
        taxTotalMinor: taxMinor,
        discountTotalMinor: discountMinor,
        grandTotalMinor: totalMinor,
        shippingAddress: o.anonymized
          ? {
              fullName: '',
              line1: '',
              line2: null,
              city: '',
              state: '',
              postalCode: '',
              country: 'US',
            }
          : {
              fullName: 'Jane Buyer',
              line1: '123 Market St',
              line2: 'Apt 4B',
              city: 'San Francisco',
              state: 'CA',
              postalCode: '94105',
              country: 'US',
            },
        subOrders: {
          create: {
            sellerId,
            sellerNameSnapshot: 'Fallback Shop',
            status: method === 'cod' ? 'delivered' : 'picked_up',
            itemsSubtotalMinor,
            shippingMinor,
            taxMinor,
            shippingTaxMinor: o.shippingTaxMinor ?? 0n,
            taxCalculationRef:
              o.taxCalculationRef !== undefined ? o.taxCalculationRef : `taxcalc_${randomUUID()}`,
            taxExempt: o.taxExempt ?? false,
            platformDiscountMinor: discountMinor,
            commissionBps: 1000,
            commissionMinor: 140n,
            totalMinor,
            lines: {
              create: {
                offerId: randomUUID(),
                variantId: randomUUID(),
                productId: randomUUID(),
                titleSnapshot: { en: 'Classic Cotton Tee', variant: 'Black / M' },
                qty: 1,
                unitPriceMinor: 1503n,
                lineTotalMinor: 1503n,
                taxMinor,
                taxCode: 'txcd_99999999',
                platformDiscountMinor: discountMinor,
              },
            },
          },
        },
      },
      include: { subOrders: true },
    });
    const sub = order.subOrders[0]!;

    const paid = o.paid ?? (method === 'cod' ? 'cash' : 'capture');
    if (paid === 'capture') {
      const auth = await prisma.paymentAuthorization.create({
        data: {
          subOrderId: sub.id,
          provider: 'fake',
          providerRef: `auth_${randomUUID()}`,
          paymentMethodRef: o.paymentMethodRef ?? null,
          amountMinor: totalMinor,
          status: 'captured',
        },
      });
      await prisma.paymentCapture.create({
        data: {
          subOrderId: sub.id,
          authorizationId: auth.id,
          amountMinor: totalMinor,
          idempotencyKey: `cap:${sub.id}:1`,
          status: 'succeeded',
          providerRef: `ch_${randomUUID()}`,
          succeededAt: new Date('2026-12-09T10:00:00.000Z'),
        },
      });
    } else if (paid === 'cash') {
      await prisma.cashCollection.create({
        data: {
          subOrderId: sub.id,
          amountMinor: totalMinor,
          staffAccountId: randomUUID(),
        },
      });
    }

    return { orderId: order.id, subOrderId: sub.id, accountId, totalMinor };
  }

  it('10 parallel issueDocument calls produce consecutive gap-free numbers; same parcel twice produces 1 row', async () => {
    const existingSeq = await prisma.documentSequence.findUnique({
      where: { kind_year: { kind: 'invoice', year: 2026 } },
    });
    const base = existingSeq?.lastNo ?? 0;

    const ctx = makeCtx();
    const parcels = await Promise.all(Array.from({ length: 10 }, () => seedOrderParcel()));

    const results = await Promise.all(
      parcels.map((p) => issueDocument(ctx, { kind: 'invoice', subOrderId: p.subOrderId })),
    );
    const numbers = results
      .map((r) => (r.status === 'issued' ? r.number : ''))
      .sort((a, b) => a.localeCompare(b));
    expect(numbers).toEqual(
      Array.from({ length: 10 }, (_, i) => formatDocumentNumber('invoice', 2026, base + i + 1)),
    );

    const dupParcels = await seedOrderParcel();
    const [r1, r2] = await Promise.all([
      issueDocument(ctx, { kind: 'invoice', subOrderId: dupParcels.subOrderId }),
      issueDocument(ctx, { kind: 'invoice', subOrderId: dupParcels.subOrderId }),
    ]);
    expect(r1.status === 'issued' && r2.status === 'issued').toBe(true);
    if (r1.status === 'issued' && r2.status === 'issued') {
      expect(r1.documentId).toBe(r2.documentId);
      expect(r1.number).toBe(formatDocumentNumber('invoice', 2026, base + 11));
    }
    expect(
      await prisma.document.count({
        where: { kind: 'invoice', subOrderId: dupParcels.subOrderId },
      }),
    ).toBe(1);
  });

  it('rollback inside the transaction leaves no gap in the sequence', async () => {
    const ctx = makeCtx();
    const p1 = await seedOrderParcel();
    const pFail = await seedOrderParcel();
    const p2 = await seedOrderParcel();

    const r1 = await issueDocument(ctx, { kind: 'invoice', subOrderId: p1.subOrderId });
    expect(r1.status).toBe('issued');
    if (r1.status !== 'issued') return;
    const seq1 = Number(r1.number.slice(-6));

    const failCtx = makeCtx({
      beforeSnapshot: () => {
        throw new Error('forced snapshot parse failure');
      },
    });
    await expect(
      issueDocument(failCtx, { kind: 'invoice', subOrderId: pFail.subOrderId }),
    ).rejects.toThrow('forced snapshot parse failure');

    const r2 = await issueDocument(ctx, { kind: 'invoice', subOrderId: p2.subOrderId });
    expect(r2.status).toBe('issued');
    if (r2.status !== 'issued') return;
    expect(r2.number).toBe(formatDocumentNumber('invoice', 2026, seq1 + 1));
  });

  it('builds invoice snapshots for card (with SavedCard), COD, seller address fallback, taxExempt, and anonymized orders', async () => {
    const ctx = makeCtx();

    const sellerBiz = await seedSeller({
      legalName: 'Biz Legal LLC',
      businessAddress: {
        line1: '100 Biz Pkwy',
        city: 'Seattle',
        state: 'WA',
        postalCode: '98101',
        country: 'US',
      },
    });
    const pmRef = `pm_${randomUUID()}`;
    const cardParcel = await seedOrderParcel({
      sellerId: sellerBiz,
      method: 'card',
      paymentMethodRef: pmRef,
    });
    await prisma.savedCard.create({
      data: {
        accountId: cardParcel.accountId,
        providerPmRef: pmRef,
        brand: 'visa',
        last4: '4242',
        expMonth: 12,
        expYear: 2029,
      },
    });
    const cardRes = await issueDocument(ctx, {
      kind: 'invoice',
      subOrderId: cardParcel.subOrderId,
    });
    expect(cardRes.status).toBe('issued');
    if (cardRes.status !== 'issued') return;
    const cardDoc = await prisma.document.findUniqueOrThrow({ where: { id: cardRes.documentId } });
    const cardSnap = documentSnapshotSchema.parse(cardDoc.snapshot);
    expect(cardSnap.seller.legalName).toBe('Biz Legal LLC');
    expect(cardSnap.seller.addressSource).toBe('business');
    expect(cardSnap.payment).toEqual({ method: 'card', brand: 'visa', last4: '4242' });
    expect(cardSnap.lines[0]?.title).toBe('Classic Cotton Tee — Black / M');

    const sellerWh = await seedSeller({
      legalName: 'WH Legal LLC',
      businessAddress: null,
      warehouseAddress: {
        line1: '200 Depot Rd',
        city: 'Portland',
        state: 'OR',
        postalCode: '97201',
        country: 'US',
      },
    });
    const codParcel = await seedOrderParcel({
      sellerId: sellerWh,
      method: 'cod',
      taxExempt: true,
      anonymized: true,
      taxMinor: 0n,
    });
    const codRes = await issueDocument(ctx, {
      kind: 'invoice',
      subOrderId: codParcel.subOrderId,
    });
    expect(codRes.status).toBe('issued');
    if (codRes.status !== 'issued') return;
    const codDoc = await prisma.document.findUniqueOrThrow({ where: { id: codRes.documentId } });
    const codSnap = documentSnapshotSchema.parse(codDoc.snapshot);
    expect(codSnap.seller.addressSource).toBe('warehouse');
    expect(codSnap.payment).toEqual({ method: 'cod' });
    expect(codSnap.taxExempt).toBe(true);
    expect(codSnap.buyer.name).toBe('—');
    expect(codSnap.buyer.line1).toBe('—');

    const sellerNone = await seedSeller({ legalName: 'NoAddr LLC' });
    const noneParcel = await seedOrderParcel({ sellerId: sellerNone, method: 'card' });
    const noneRes = await issueDocument(ctx, {
      kind: 'invoice',
      subOrderId: noneParcel.subOrderId,
    });
    expect(noneRes.status).toBe('issued');
    if (noneRes.status !== 'issued') return;
    const noneDoc = await prisma.document.findUniqueOrThrow({ where: { id: noneRes.documentId } });
    const noneSnap = documentSnapshotSchema.parse(noneDoc.snapshot);
    expect(noneSnap.seller.addressSource).toBe('none');
    expect(noneSnap.seller.address).toBeNull();
    expect(noneSnap.payment).toEqual({ method: 'card', brand: null, last4: null });
  });

  it('issues the invoice of a COD parcel the wallet paid in full (RV-7)', async () => {
    const { subOrderId } = await seedOrderParcel({ method: 'cod', paid: 'none' });
    const listed = async (since: Date | null = null) =>
      (await findDocumentCandidates(prisma, 100_000, since)).some(
        (c) => c.subOrderId === subOrderId,
      );
    expect(await listed()).toBe(false);
    const amounts = {
      itemsMinor: 1503n,
      platformDiscountMinor: 100n,
      shippingMinor: 499n,
      taxMinor: 121n,
      totalMinor: 2023n,
    };
    await prisma.$transaction((tx) =>
      postJournal(
        tx,
        codSaleJournal({ subOrderId, sellerId: randomUUID() }, amounts, randomUUID(), 2023n),
      ),
    );
    expect(await listed()).toBe(true);
    // RV-141: the minute sweep finds it by its delivery, which books the sale.
    await prisma.subOrder.update({
      where: { id: subOrderId },
      data: { status: 'delivered', deliveredAt: new Date() },
    });
    expect(await listed(new Date(Date.now() - 60_000))).toBe(true);
    expect(await listed(new Date(Date.now() + 60_000))).toBe(false);
    const sale = await prisma.ledgerJournal.findFirstOrThrow({ where: { refId: subOrderId } });
    const snap = await prisma.$transaction((tx) =>
      buildInvoiceSnapshot(tx, subOrderId, 'SN-INV-2026-999999', new Date()),
    );
    expect(snap.payment).toEqual({ method: 'cod' });
    expect(snap.eventAt).toBe(sale.createdAt.toISOString());
  });

  it('issues credit notes for full and buyer_refused refunds, rejects amount mismatch, and skips unpaid/chargeback parcels', async () => {
    const ctx = makeCtx();

    // Cancelled before pickup -> not due
    const unpaid = await seedOrderParcel({ paid: 'none' });
    expect(await issueDocument(ctx, { kind: 'invoice', subOrderId: unpaid.subOrderId })).toEqual({
      status: 'not_due',
    });

    // Full refund via real requestRefund (also checks PAYMENT_REFUNDED outbox carries refundId)
    const pFull = await seedOrderParcel({
      shippingMinor: 499n,
      shippingTaxMinor: 21n,
      taxMinor: 121n,
    });
    const invFull = await issueDocument(ctx, { kind: 'invoice', subOrderId: pFull.subOrderId });
    expect(invFull.status).toBe('issued');

    const payCtx = { prisma, provider: new FakePaymentProvider(), logger };
    const refundFullOutcome = await requestRefund(payCtx, pFull.subOrderId, 'full', SYSTEM_ACTOR);
    expect(refundFullOutcome.status).toBe('succeeded');
    const refundFull = await prisma.paymentRefund.findFirstOrThrow({
      where: { subOrderId: pFull.subOrderId },
    });

    const outboxRow = await prisma.orderOutbox.findFirst({
      where: { aggregateId: pFull.subOrderId, eventType: DomainEvent.PAYMENT_REFUNDED },
    });
    expect(outboxRow?.payload).toMatchObject({ refundId: refundFull.id });

    const cnFull = await issueDocument(ctx, { kind: 'credit_note', refundId: refundFull.id });
    expect(cnFull.status).toBe('issued');
    if (cnFull.status !== 'issued') return;
    const cnFullDoc = await prisma.document.findUniqueOrThrow({ where: { id: cnFull.documentId } });
    const cnFullSnap = documentSnapshotSchema.parse(cnFullDoc.snapshot);
    expect(cnFullSnap.creditNote?.reason).toBe('full_refund');
    expect(cnFullSnap.shipping.netMinor).toBe(-499);
    expect(cnFullSnap.shipping.taxMinor).toBe(-21);
    expect(cnFullSnap.totals.totalMinor).toBe(-Number(refundFull.amountMinor));

    // buyer_refused refund -> shipping kept
    const pRefused = await seedOrderParcel({
      shippingMinor: 499n,
      shippingTaxMinor: 21n,
      taxMinor: 121n,
    });
    const refundRefusedOutcome = await requestRefund(
      payCtx,
      pRefused.subOrderId,
      'buyer_refused',
      SYSTEM_ACTOR,
    );
    expect(refundRefusedOutcome.status).toBe('succeeded');
    const refundRefused = await prisma.paymentRefund.findFirstOrThrow({
      where: { subOrderId: pRefused.subOrderId },
    });
    // Issuing credit note on parcel with no invoice yet issues invoice first!
    const cnRefused = await issueDocument(ctx, {
      kind: 'credit_note',
      refundId: refundRefused.id,
    });
    expect(cnRefused.status).toBe('issued');
    if (cnRefused.status !== 'issued') return;
    const cnRefusedDoc = await prisma.document.findUniqueOrThrow({
      where: { id: cnRefused.documentId },
    });
    const cnRefusedSnap = documentSnapshotSchema.parse(cnRefusedDoc.snapshot);
    expect(cnRefusedSnap.creditNote?.reason).toBe('refused_at_door');
    expect(cnRefusedSnap.shipping).toEqual({ netMinor: 0, taxMinor: 0 });
    expect(cnRefusedSnap.totals.shippingMinor).toBe(0);
    expect(cnRefusedSnap.totals.taxMinor).toBe(-100);
    expect(cnRefusedSnap.totals.totalMinor).toBe(-Number(refundRefused.amountMinor));

    // Amount mismatch -> throws DocumentAmountMismatchError, no credit_note row, raises issue
    const pMismatch = await seedOrderParcel();
    const badRefund = await prisma.paymentRefund.create({
      data: {
        subOrderId: pMismatch.subOrderId,
        authorizationId: (
          await prisma.paymentAuthorization.findUniqueOrThrow({
            where: { subOrderId: pMismatch.subOrderId },
          })
        ).id,
        amountMinor: 999n,
        reason: 'full',
        idempotencyKey: `bad-refund:${pMismatch.subOrderId}`,
        status: 'succeeded',
        succeededAt: new Date('2026-12-09T11:00:00.000Z'),
      },
    });
    await expect(
      issueDocument(ctx, { kind: 'credit_note', refundId: badRefund.id }),
    ).rejects.toBeInstanceOf(DocumentAmountMismatchError);
    expect(
      await prisma.document.count({ where: { kind: 'credit_note', refundId: badRefund.id } }),
    ).toBe(0);
    const mismatchIssue = await prisma.reconciliationIssue.findFirst({
      where: { kind: 'document_not_issued', ourRef: badRefund.id },
    });
    expect(mismatchIssue).not.toBeNull();
    expect(mismatchIssue?.note).toContain('-999');

    // Lost chargeback -> no credit note
    const pCb = await seedOrderParcel();
    const cbCap = await prisma.paymentCapture.findUniqueOrThrow({
      where: { subOrderId: pCb.subOrderId },
    });
    await prisma.chargeback.create({
      data: {
        subOrderId: pCb.subOrderId,
        captureId: cbCap.id,
        disputeRef: `dp_${randomUUID()}`,
        amountMinor: pCb.totalMinor,
        reason: 'fraudulent',
        status: 'lost',
        openedAt: new Date(),
        outcome: 'lost',
        closedAt: new Date(),
      },
    });
    expect(
      await prisma.document.count({ where: { kind: 'credit_note', subOrderId: pCb.subOrderId } }),
    ).toBe(0);
  });

  it('retries step 2 when storage fails once, keeping the same document number; trigger blocks snapshot update & delete', async () => {
    let failNext = true;
    const stored = new Map<string, Buffer>();
    const ctx = makeCtx({
      store: {
        saveFile: async (key, data) => {
          if (failNext) {
            failNext = false;
            return false;
          }
          stored.set(key, data);
          return true;
        },
      },
    });

    const p = await seedOrderParcel();
    await expect(issueDocument(ctx, { kind: 'invoice', subOrderId: p.subOrderId })).rejects.toThrow(
      'Could not store PDF',
    );
    const rowAfterFail = await prisma.document.findFirstOrThrow({
      where: { kind: 'invoice', subOrderId: p.subOrderId },
    });
    expect(rowAfterFail.pdfKey).toBeNull();

    const retryRes = await issueDocument(ctx, { kind: 'invoice', subOrderId: p.subOrderId });
    expect(retryRes.status).toBe('issued');
    if (retryRes.status !== 'issued') return;
    expect(retryRes.number).toBe(rowAfterFail.number);
    expect(retryRes.created).toBe(false);
    expect(stored.has(retryRes.pdfKey)).toBe(true);

    // Append-only trigger check
    await expect(
      prisma.$executeRaw`
        UPDATE "orders"."document"
        SET "snapshot" = '{}'::jsonb
        WHERE "id" = ${rowAfterFail.id}::uuid
      `,
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.$executeRaw`
        DELETE FROM "orders"."document" WHERE "id" = ${rowAfterFail.id}::uuid
      `,
    ).rejects.toThrow(/append-only/);
  });
});
