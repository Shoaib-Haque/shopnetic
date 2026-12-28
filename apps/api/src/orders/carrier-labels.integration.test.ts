import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminLabelListQuerySchema, adminParcelListQuerySchema } from '@shopnetic/contracts';
import {
  FakeCarrierProvider,
  FakePaymentProvider,
  settlePending,
  type OperationParams,
  type OperationResult,
  PaymentError,
  checkLabelVoid,
  closeLabelsForCancel,
  lookUpBuyingLabel,
  recordCarrierBill,
  recordLabelCorrection,
  requestLabel,
  requestLabelVoid,
  sendLabelVoid,
  switchToOwnStaff,
  type LabelContext,
} from '@shopnetic/payments';
import type { Actor } from '@shopnetic/auth';
import { sweepOrderDeadlines } from '../../../workers/src/orders/order-deadline-sweeper.js';
import {
  sweepCarrierLabels,
  sweepCarrierLabelsDaily,
} from '../../../workers/src/shipping/carrier-label-sweeper.js';
import { LabelsAdminService } from '../shipping/labels-admin.service.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerOrdersService } from './seller-orders.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};
const DAY_MS = 86_400_000;
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };

/**
 * Carrier labels, plan/50 SH4a steps 4 to 6: buy, charge, pack, void, cancel, jobs. The fake
 * carrier is steered by `fake:<scenario>` in the buyer's address line 2.
 */
describe.skipIf(!hasDb)('Carrier labels, plan/50 SH4a (integration)', () => {
  let kit: BoxesKit;
  let carrier: FakeCarrierProvider;
  let ctx: LabelContext;
  const files = new Map<string, Uint8Array>();
  let sellerActor: { type: 'seller'; accountId: string };

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh4a');
    carrier = new FakeCarrierProvider();
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger: quiet,
      carrier,
      sender: { email: 'labels@shopnetic.test', phone: '+15550100100' },
      files: {
        put: async (key, bytes) => {
          files.set(key, bytes);
        },
        remove: async (key) => {
          files.delete(key);
        },
      },
    };
    sellerActor = { type: 'seller', accountId: kit.seller.accountId };
    const address = {
      line1: '1 Main',
      city: 'Dallas',
      state: 'TX',
      postalCode: '75001',
      country: 'US',
    };
    await kit.prisma.warehouse.updateMany({
      where: { id: { in: [kit.dallas, kit.reno] } },
      data: { address },
    });
  });
  afterAll(() => kit.close());

  /** A card order of one box that goes by carrier. */
  async function carrierOrder(scenario = 'ok', card = 'pm_card_visa') {
    const o = await kit.place(
      [{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }],
      'card',
      card,
    );
    const order = await kit.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } });
    const shippingAddress =
      typeof order.shippingAddress === 'object' && order.shippingAddress !== null
        ? { ...order.shippingAddress, line2: scenario === 'ok' ? null : `fake:${scenario}` }
        : {};
    await kit.prisma.order.update({ where: { id: o.order.id }, data: { shippingAddress } });
    await kit.prisma.subOrder.update({ where: { id: o.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({
      where: { subOrderId: o.partId },
      data: { way: 'carrier' },
    });
    const [box] = await kit.boxesOf(o.partId);
    if (!box) throw new Error('no box');
    return { ...o, boxId: box.id };
  }
  const labelsOf = (parcelId: string) =>
    kit.prisma.shippingLabel.findMany({ where: { parcelId }, orderBy: { createdAt: 'asc' } });
  const boxOf = (id: string) => kit.prisma.parcel.findUniqueOrThrow({ where: { id } });
  const journals = (refId: string) =>
    kit.prisma.ledgerJournal.findMany({ where: { refId }, select: { type: true } });
  const codeOf = async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (err: unknown) {
      return err instanceof PaymentError ? err.code : `other:${String(err)}`;
    }
    return 'none';
  };
  const buy = (boxId: string) =>
    requestLabel(ctx, { parcelId: boxId, size: SIZE, actor: sellerActor });

  describe('buying', () => {
    it('charges the card, buys the label, packs the box and books the cost (SH-T37)', async () => {
      const o = await carrierOrder();
      const out = await buy(o.boxId);
      expect(out.status).toBe('bought');
      expect((await boxOf(o.boxId)).status).toBe('packed');
      const capture = await kit.prisma.paymentCapture.findUniqueOrThrow({
        where: { subOrderId: o.partId },
      });
      expect([capture.status, capture.parcelId]).toEqual(['succeeded', o.boxId]);
      const [label] = await labelsOf(o.boxId);
      expect(label?.captureId).toBe(capture.id);
      expect(label?.trackingNo).toBeTruthy();
      expect((await journals(out.labelId)).map((j) => j.type)).toEqual(['carrier_label']);
      expect(label?.fileKey).toBe(`carrier-labels/${out.labelId}.pdf`);
      expect(files.has(`carrier-labels/${out.labelId}.pdf`)).toBe(true);
    });

    it('gives the same label to a second request and never buys twice', async () => {
      const o = await carrierOrder();
      const first = await buy(o.boxId);
      const buys = carrier.calls.filter((c) => c.method === 'buyLabel').length;
      const again = await buy(o.boxId);
      expect(again.labelId).toBe(first.labelId);
      expect(carrier.calls.filter((c) => c.method === 'buyLabel').length).toBe(buys);
      expect(await labelsOf(o.boxId)).toHaveLength(1);
    });

    it('shows the label to the seller without its cost, with tracking on the box', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      const detail = await kit.sellerOrders.get(kit.seller, o.partId);
      const view = detail.boxes[0];
      expect(view?.way).toBe('carrier');
      expect(view?.label?.status).toBe('bought');
      expect(view?.label?.hasFile).toBe(true);
      expect(view?.trackingNo).toBeTruthy();
      expect(JSON.stringify(view?.label)).not.toContain('cost');
    });

    it('refuses pack of a carrier box: the label packs it (LABEL_NEEDED)', async () => {
      const o = await carrierOrder();
      const err = await kit.pack(o.partId).catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'LABEL_NEEDED' });
      expect((await boxOf(o.boxId)).status).toBe('waiting');
    });

    it('a declined card leaves a failed label and the box waiting (SH-T38)', async () => {
      const o = await carrierOrder('ok', 'pm_card_captureDeclined');
      const out = await buy(o.boxId);
      expect([out.status, out.failureCode]).toEqual(['failed', 'payment_declined']);
      expect((await boxOf(o.boxId)).status).toBe('waiting');
      expect(carrier.calls.some((c) => c.method === 'buyLabel' && c.ref.includes(o.boxId))).toBe(
        false,
      );
      expect(await journals(out.labelId)).toEqual([]);
    });

    it('refuses while the payment check runs: no label and no charge (plan/55 FR-T7)', async () => {
      const o = await carrierOrder();
      const where = { id: o.order.id };
      await kit.prisma.order.update({ where, data: { heldAt: new Date() } });
      expect(await codeOf(() => buy(o.boxId))).toBe('ORDER_ON_HOLD');
      expect(await labelsOf(o.boxId)).toEqual([]);
      expect(await kit.prisma.paymentCapture.count({ where: { subOrderId: o.partId } })).toBe(0);
      await kit.prisma.order.update({ where, data: { holdReleasedAt: new Date() } });
      expect((await buy(o.boxId)).status).toBe('bought');
    });

    it('refuses a bad address and writes nothing (LABEL_ADDRESS_INVALID)', async () => {
      const o = await carrierOrder('address_invalid');
      expect(await codeOf(() => buy(o.boxId))).toBe('LABEL_ADDRESS_INVALID');
      expect(await labelsOf(o.boxId)).toEqual([]);
      expect(await kit.prisma.paymentCapture.count({ where: { subOrderId: o.partId } })).toBe(0);
    });

    it('refuses no rates (LABEL_NO_RATE) and a warehouse with no state (LABEL_SENDER_INVALID)', async () => {
      const o = await carrierOrder('no_rates');
      expect(await codeOf(() => buy(o.boxId))).toBe('LABEL_NO_RATE');
      const p = await carrierOrder();
      await kit.prisma.parcel.update({
        where: { id: p.boxId },
        data: { warehouseId: kit.reno },
      });
      await kit.prisma.warehouse.update({
        where: { id: kit.reno },
        data: { address: { line1: '1 Main', city: 'Reno', postalCode: '89501', country: 'US' } },
      });
      expect(await codeOf(() => buy(p.boxId))).toBe('LABEL_SENDER_INVALID');
      await kit.prisma.warehouse.update({
        where: { id: kit.reno },
        data: {
          address: {
            line1: '1 Main',
            city: 'Reno',
            state: 'NV',
            postalCode: '89501',
            country: 'US',
          },
        },
      });
    });

    it('a label above the limit fails as too_expensive, with no charge (SH-T43)', async () => {
      const o = await carrierOrder('too_expensive');
      expect(await codeOf(() => buy(o.boxId))).toBe('LABEL_TOO_EXPENSIVE');
      const [label] = await labelsOf(o.boxId);
      expect([label?.status, label?.failureCode]).toEqual(['failed', 'too_expensive']);
      expect(await kit.prisma.paymentCapture.count({ where: { subOrderId: o.partId } })).toBe(0);
    });

    it('a refused carrier account tries the next carrier (SH-T42a)', async () => {
      const o = await carrierOrder('carrier_account');
      const out = await buy(o.boxId);
      expect(out.status).toBe('bought');
      const [label] = await labelsOf(o.boxId);
      expect(label?.carrier).not.toBe('UPS');
    });

    it('refuses a cash-on-delivery part (INVALID_STATE)', async () => {
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 2 }), qty: 1 }], 'cod');
      await kit.prisma.parcel.updateMany({
        where: { subOrderId: o.partId },
        data: { way: 'carrier' },
      });
      const [box] = await kit.boxesOf(o.partId);
      expect(await codeOf(() => buy(box?.id ?? randomUUID()))).toBe('INVALID_STATE');
    });
  });

  describe('a purchase without an answer (SH-T39)', () => {
    it('stays buying, then the look-up finds our label', async () => {
      const o = await carrierOrder('buy_unknown_bought');
      const out = await buy(o.boxId);
      expect(out.status).toBe('buying');
      expect((await boxOf(o.boxId)).status).toBe('waiting');
      await kit.prisma.shippingLabel.update({
        where: { id: out.labelId },
        data: { nextTryAt: new Date(Date.now() - 1000) },
      });
      const found = await lookUpBuyingLabel(ctx, out.labelId);
      expect(found.status).toBe('bought');
      expect((await boxOf(o.boxId)).status).toBe('packed');
    });

    it('fails as not_bought after two empty look-ups, and the card stays charged', async () => {
      const o = await carrierOrder('buy_unknown_not_bought');
      const out = await buy(o.boxId);
      expect(out.status).toBe('buying');
      for (let i = 0; i < 2; i += 1) {
        await kit.prisma.shippingLabel.update({
          where: { id: out.labelId },
          data: { nextTryAt: new Date(Date.now() - 1000) },
        });
        await lookUpBuyingLabel(ctx, out.labelId);
      }
      const [label] = await labelsOf(o.boxId);
      expect([label?.status, label?.failureCode]).toEqual(['failed', 'not_bought']);
      expect((await boxOf(o.boxId)).status).toBe('waiting');
      // A new request may buy again; the part is paid already.
      expect((await buy(o.boxId)).status).toBe('buying');
    });
  });

  describe('the card charge never moves a carrier box (SH-T38)', () => {
    it('a capture the settle job finishes leaves a packed carrier box packed', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      expect((await boxOf(o.boxId)).status).toBe('packed');
      // Built directly: the capture of the label box still open when the label was saved.
      await kit.prisma.paymentCapture.update({
        where: { subOrderId: o.partId },
        data: { status: 'pending', succeededAt: null, nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await settlePending({ prisma: kit.prisma, provider: kit.provider, logger: quiet });
      const capture = await kit.prisma.paymentCapture.findUniqueOrThrow({
        where: { subOrderId: o.partId },
      });
      expect(capture.status).toBe('succeeded');
      const box = await boxOf(o.boxId);
      expect([box.status, box.pickedUpAt]).toEqual(['packed', null]);
    });
  });

  describe('void (SH-T49)', () => {
    it('unpacks the box, voids at the carrier and reverses the cost', async () => {
      const o = await carrierOrder();
      const out = await buy(o.boxId);
      const asked = await requestLabelVoid(ctx, o.boxId, sellerActor);
      // The carrier queues the void; the daily job reads the answer.
      expect(asked.status).toBe('void_pending');
      expect((await checkLabelVoid(ctx, out.labelId)).status).toBe('voided');
      expect((await boxOf(o.boxId)).status).toBe('waiting');
      expect((await journals(out.labelId)).map((j) => j.type).sort()).toEqual([
        'carrier_label',
        'carrier_label_void',
      ]);
      // A new label may be bought for the box.
      expect((await buy(o.boxId)).status).toBe('bought');
    });

    it('a refused void goes to the admin list as needing attention', async () => {
      const o = await carrierOrder('void_refused');
      const out = await buy(o.boxId);
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      expect((await checkLabelVoid(ctx, out.labelId)).status).toBe('void_refused');
      const admin = new LabelsAdminService(
        kit.prisma as PrismaService,
        new LabelOperationsService(kit.prisma as PrismaService, storageStub(), ctx.provider, {
          provider: 'none',
        }),
      );
      const list = await admin.list(adminLabelListQuerySchema.parse({ attention: 'true' }));
      expect(list.items.find((r) => r.id === out.labelId)?.attention).toBe(true);
      expect(list.items.find((r) => r.id === out.labelId)?.costMinor).toBeGreaterThan(0);
    });

    it('refuses once the box has left (LABEL_ALREADY_SCANNED)', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      await kit.prisma.parcel.update({ where: { id: o.boxId }, data: { status: 'picked_up' } });
      expect(await codeOf(() => requestLabelVoid(ctx, o.boxId, sellerActor))).toBe(
        'LABEL_ALREADY_SCANNED',
      );
    });
  });

  describe('cancel (SH-T45, SH-T47)', () => {
    it('the buyer cannot cancel a part charged for a label (PAID_NO_CANCEL)', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      // Voided: the box waits again, but the part stays charged.
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      const view = await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
      expect(view.subOrders[0]?.canCancel).toBe(false);
      const buyer: Actor = { accountId: o.buyerId, plane: 'marketplace', grants: [] };
      const { updatedAt } = await kit.prisma.subOrder.findUniqueOrThrow({
        where: { id: o.partId },
      });
      const err = await kit.buyerOrders
        .cancelMySubOrder(
          buyer,
          o.order.orderNumber,
          o.partId,
          { expectedUpdatedAt: updatedAt.toISOString(), reason: 'changed_mind' },
          meta,
        )
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'PAID_NO_CANCEL' });
    });

    it('the seller cancel refunds the whole part and voids the label', async () => {
      const o = await carrierOrder();
      const out = await buy(o.boxId);
      const { updatedAt } = await kit.sellerOrders.get(kit.seller, o.partId);
      await kit.sellerOrders.cancel(
        kit.seller,
        o.partId,
        { expectedUpdatedAt: updatedAt, reason: 'cannot_fulfil' },
        meta,
      );
      const refund = await kit.prisma.paymentRefund.findFirst({ where: { subOrderId: o.partId } });
      expect(refund).not.toBeNull();
      const [label] = await labelsOf(o.boxId);
      expect(label?.status).toBe('void_pending');
      await sendLabelVoid(ctx, out.labelId);
      await checkLabelVoid(ctx, out.labelId);
      expect((await labelsOf(o.boxId))[0]?.status).toBe('voided');
    });

    it('a label being bought blocks the cancel (LABEL_PENDING)', async () => {
      const o = await carrierOrder('buy_unknown_not_bought');
      await buy(o.boxId);
      const code = await codeOf(() =>
        kit.prisma.$transaction((tx) => closeLabelsForCancel(tx, o.partId)),
      );
      expect(code).toBe('LABEL_PENDING');
    });
  });

  describe('delivery staff never see carrier boxes (SH-T52)', () => {
    it('is not in the pool, cannot be taken and is not in the admin views', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      const pool = await kit.delivery.list(kit.staff, { view: 'pickup', limit: 100 });
      expect(pool.data.some((p) => p.id === o.boxId)).toBe(false);
      expect(
        await kit.delivery.take(kit.staff, o.boxId, meta).catch((e: unknown) => e),
      ).toMatchObject({
        code: 'PARCEL_NOT_FOUND',
      });
      for (const view of ['active', 'waiting_pickup'] as const) {
        const page = await kit.adminDeliveries.list(
          adminParcelListQuerySchema.parse({ view, limit: 50 }),
        );
        expect(page.data.some((p) => p.id === o.boxId)).toBe(false);
      }
    });
  });

  describe('the shared staff filter alone keeps carrier boxes out (SH-T52)', () => {
    it('counts, take and reassign see the box only after it is own staff', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      // A parcel code as an own-staff pack gives one: only `way` tells the two apart now.
      await kit.prisma.parcel.update({
        where: { id: o.boxId },
        data: { parcelCode: `T${randomUUID().replace(/-/g, '').slice(0, 11).toUpperCase()}` },
      });
      const counts = async () => {
        const pool = await kit.delivery.list(kit.staff, { view: 'pickup', limit: 1 });
        const admin = await kit.adminDeliveries.list(
          adminParcelListQuerySchema.parse({ view: 'waiting_pickup', limit: 1 }),
        );
        return [pool.counts.pickup, admin.counts.waiting_pickup, admin.counts.active];
      };
      const before = await counts();
      expect(
        await kit.delivery.take(kit.staff, o.boxId, meta).catch((e: unknown) => e),
      ).toMatchObject({ code: 'PARCEL_NOT_FOUND' });
      expect(
        await kit.adminDeliveries
          .reassign(
            kit.staff,
            o.boxId,
            { staffAccountId: kit.staff.accountId, expectedAssignedTo: null },
            meta,
          )
          .catch((e: unknown) => e),
      ).toMatchObject({ code: 'PARCEL_NOT_FOUND' });
      await kit.prisma.parcel.update({ where: { id: o.boxId }, data: { way: 'own_staff' } });
      expect(await counts()).toEqual(before.map((n) => n + 1));
      await kit.prisma.parcel.update({ where: { id: o.boxId }, data: { way: 'carrier' } });
    });
  });

  describe('jobs (SH-T40, SH-T44, SH-T46, SH-T48)', () => {
    it('a bank without an answer leaves the label pending; the jobs finish both', async () => {
      const o = await carrierOrder();
      const silent = new SilentCaptureProvider();
      const out = await requestLabel(
        { ...ctx, provider: silent },
        { parcelId: o.boxId, size: SIZE, actor: sellerActor },
      );
      expect(out.status).toBe('pending');
      expect((await boxOf(o.boxId)).status).toBe('waiting');
      // The settle job finishes the charge with a bank that answers.
      await kit.prisma.paymentCapture.update({
        where: { subOrderId: o.partId },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await settlePending({ prisma: kit.prisma, provider: kit.provider, logger: quiet });
      await kit.prisma.shippingLabel.update({
        where: { id: out.labelId },
        data: { nextTryAt: new Date(Date.now() - 1000) },
      });
      await sweepCarrierLabels(ctx);
      expect((await labelsOf(o.boxId))[0]?.status).toBe('bought');
      expect((await boxOf(o.boxId)).status).toBe('packed');
    });

    it('the daily job deletes our file copy 30 days after a void', async () => {
      const o = await carrierOrder();
      const out = await buy(o.boxId);
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      await checkLabelVoid(ctx, out.labelId);
      await kit.prisma.shippingLabel.update({
        where: { id: out.labelId },
        data: { voidedAt: new Date(Date.now() - 31 * DAY_MS) },
      });
      await sweepCarrierLabelsDaily(ctx);
      const [label] = await labelsOf(o.boxId);
      expect(label?.fileDeletedAt).not.toBeNull();
      expect(files.has(`carrier-labels/${out.labelId}.pdf`)).toBe(false);
    });

    it('the deadline job refunds a charged part whose box is 7 days late, not one with a label', async () => {
      const late = await carrierOrder();
      // Charged, then the label voided: the box waits with no open label.
      await buy(late.boxId);
      await requestLabelVoid(ctx, late.boxId, sellerActor);
      const kept = await carrierOrder();
      await buy(kept.boxId);
      await requestLabelVoid(ctx, kept.boxId, sellerActor);
      await kit.prisma.shippingLabel.create({
        data: {
          parcelId: kept.boxId,
          subOrderId: kept.partId,
          sellerId: kit.sellerId,
          status: 'pending',
          provider: 'fake',
          rateRef: `fake_rate.ok.USPS.${randomUUID().slice(0, 8)}`,
          carrier: 'USPS',
          service: 'Ground',
          costMinor: 700n,
          weightG: 1,
          lengthMm: 10,
          widthMm: 10,
          heightMm: 10,
          nextTryAt: new Date(Date.now() + DAY_MS),
        },
      });
      const old = new Date(Date.now() - 8 * DAY_MS);
      await kit.prisma.parcel.updateMany({
        where: { id: { in: [late.boxId, kept.boxId] } },
        data: { packBy: old },
      });
      await sweepOrderDeadlines({
        prisma: kit.prisma,
        provider: ctx.provider,
        logger: quiet,
      });
      expect(
        (await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: late.partId } })).status,
      ).toBe('cancelled');
      expect(await kit.prisma.paymentRefund.count({ where: { subOrderId: late.partId } })).toBe(1);
      expect(
        (await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: kept.partId } })).status,
      ).not.toBe('cancelled');
    });

    it('step 5 leaves a late box with an open label after another box left (SH-T48)', async () => {
      const o = await kit.two();
      const [first, second] = (await kit.boxesOf(o.partId)).map((b) => b.id);
      await kit.pack(o.partId, first);
      await kit.pickup(first ?? '');
      await kit.prisma.parcel.update({ where: { id: second ?? '' }, data: { way: 'carrier' } });
      await kit.prisma.shippingLabel.create({
        data: {
          parcelId: second ?? '',
          subOrderId: o.partId,
          sellerId: kit.sellerId,
          status: 'buying',
          provider: 'fake',
          rateRef: `fake_rate.ok.USPS.${randomUUID().slice(0, 8)}`,
          carrier: 'USPS',
          service: 'Ground',
          costMinor: 700n,
          weightG: 1,
          lengthMm: 10,
          widthMm: 10,
          heightMm: 10,
          nextTryAt: new Date(Date.now() + DAY_MS),
        },
      });
      await kit.prisma.parcel.update({
        where: { id: second ?? '' },
        data: { packBy: new Date(Date.now() - 8 * DAY_MS) },
      });
      await sweepOrderDeadlines({ prisma: kit.prisma, provider: ctx.provider, logger: quiet });
      expect((await boxOf(second ?? '')).status).toBe('waiting');
    });

    it('the hold step does not cancel a captured part (step 4a)', async () => {
      const o = await carrierOrder();
      await buy(o.boxId);
      await kit.prisma.paymentAuthorization.updateMany({
        where: { subOrderId: o.partId },
        data: { authExpiresAt: new Date(Date.now() - DAY_MS) },
      });
      await sweepOrderDeadlines({ prisma: kit.prisma, provider: ctx.provider, logger: quiet });
      expect(
        (await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } })).status,
      ).not.toBe('cancelled');
    });
  });

  describe('admin (SH-T51, SH-T53)', () => {
    it('books a correction and a bill, and switches a box to own staff', async () => {
      const o = await carrierOrder();
      const out = await buy(o.boxId);
      const staffActor = { type: 'staff' as const, accountId: kit.staff.accountId };
      const correction = await kit.prisma.$transaction((tx) =>
        recordLabelCorrection(
          tx,
          out.labelId,
          { adjustmentId: randomUUID(), amountMinor: 250n, reference: 'ADJ-1', note: '' },
          staffActor,
        ),
      );
      const bill = await kit.prisma.$transaction((tx) =>
        recordCarrierBill(
          tx,
          { billId: randomUUID(), amountMinor: 1000n, reference: 'BILL-1', note: '' },
          staffActor,
        ),
      );
      expect(correction).not.toBe(bill);
      const p = await carrierOrder();
      await kit.prisma.$transaction((tx) =>
        switchToOwnStaff(tx, p.boxId, staffActor, 'carrier down'),
      );
      expect((await boxOf(p.boxId)).way).toBe('own_staff');
      // With a bought label the switch is refused.
      expect(
        await codeOf(() =>
          kit.prisma.$transaction((tx) => switchToOwnStaff(tx, o.boxId, staffActor, '')),
        ),
      ).not.toBe('none');
    });
  });

  describe('seller routes', () => {
    it('buys through the seller service and refuses another shop', async () => {
      const o = await carrierOrder();
      const labels = new LabelOperationsService(
        kit.prisma as PrismaService,
        storageStub(),
        ctx.provider,
        { provider: 'fake', sender: { email: 'labels@shopnetic.test', phone: '+15550100100' } },
      );
      const service = new SellerOrdersService(
        kit.prisma as PrismaService,
        kit.payments,
        kit.stock,
        undefined,
        undefined,
        undefined,
        undefined,
        labels,
      );
      const { updatedAt } = await kit.sellerOrders.get(kit.seller, o.partId);
      const detail = await service.requestLabel(kit.seller, o.partId, o.boxId, {
        ...SIZE,
        expectedUpdatedAt: updatedAt,
      });
      expect(detail.boxes[0]?.label?.status).toBe('bought');
      const other: Actor = {
        ...kit.seller,
        grants: [{ ...kit.seller.grants[0]!, scopeId: randomUUID() }],
      };
      expect(
        await service.labelFile(other, o.partId, o.boxId).catch((e: unknown) => e),
      ).toMatchObject({ message: expect.stringContaining('not authorized') });
    });
  });
});

/** A bank that never answers a capture (a network error). */
class SilentCaptureProvider extends FakePaymentProvider {
  override async capture(_params: OperationParams): Promise<OperationResult> {
    throw new Error('timeout');
  }
}

function storageStub() {
  return {
    saveFile: async () => undefined,
    deleteFile: async () => true,
    createViewUrl: async (key: string) => `https://files.test/${key}`,
  };
}
