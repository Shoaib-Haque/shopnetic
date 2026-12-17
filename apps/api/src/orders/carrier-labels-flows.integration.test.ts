import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminCancelRequestSchema } from '@shopnetic/contracts';
import {
  FakeCarrierProvider,
  FakePaymentProvider,
  copyLabelFile,
  lookUpBuyingLabel,
  requestLabel,
  requestLabelVoid,
  settlePending,
  switchToOwnStaff,
  type BoughtLabel,
  type BuyParams,
  type CarrierResult,
  type LabelContext,
  type OperationParams,
  type OperationResult,
} from '@shopnetic/payments';
import type { Actor } from '@shopnetic/auth';
import { sweepCarrierLabels } from '../../../workers/src/shipping/carrier-label-sweeper.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SellerOrdersService } from './seller-orders.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const meta = {};
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };
const SENDER = { email: 'labels@shopnetic.test', phone: '+15550100100' };

/** Every log line, to check that no name, address, phone or key is written. */
const lines: string[] = [];
const logger = {
  info: (obj: Record<string, unknown>, msg: string) => lines.push(`${msg} ${JSON.stringify(obj)}`),
  warn: (obj: Record<string, unknown>, msg: string) => lines.push(`${msg} ${JSON.stringify(obj)}`),
  error: (obj: Record<string, unknown>, msg: string) => lines.push(`${msg} ${JSON.stringify(obj)}`),
};

/** The carrier buys, then the answer is lost (a crash after the purchase). */
class LostAnswerCarrier extends FakeCarrierProvider {
  lose = false;
  override async buyLabel(params: BuyParams): Promise<CarrierResult<BoughtLabel>> {
    const answer = await super.buyLabel(params);
    if (this.lose) throw new Error('crash after the purchase');
    return answer;
  }
}

/** A bank that never answers a capture. */
class SilentCaptureProvider extends FakePaymentProvider {
  override async capture(_params: OperationParams): Promise<OperationResult> {
    throw new Error('timeout');
  }
}

/**
 * Carrier labels, plan/50 SH4a: the money paths (wallet, two boxes, mixed ways), crashes between the
 * steps of SH-T37, races, admin cancel, permissions, ledger and logs.
 */
describe.skipIf(!hasDb)('Carrier labels, flows of plan/50 SH4a (integration)', () => {
  let kit: BoxesKit;
  let carrier: LostAnswerCarrier;
  let ctx: LabelContext;
  const files = new Map<string, Uint8Array>();
  let failPut = false;
  let sellerActor: { type: 'seller'; accountId: string };

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh4a-flows');
    carrier = new LostAnswerCarrier();
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger,
      carrier,
      sender: SENDER,
      files: {
        put: async (key, bytes) => {
          if (failPut) throw new Error('storage down');
          files.set(key, bytes);
        },
        remove: async (key) => {
          files.delete(key);
        },
      },
    };
    sellerActor = { type: 'seller', accountId: kit.seller.accountId };
    for (const [id, city, state] of [
      [kit.dallas, 'Dallas', 'TX'],
      [kit.reno, 'Reno', 'NV'],
    ] as const) {
      await kit.prisma.warehouse.update({
        where: { id },
        data: { address: { line1: '1 Main', city, state, postalCode: '75001', country: 'US' } },
      });
    }
  });
  afterAll(() => kit.close());

  type Placed = Awaited<ReturnType<BoxesKit['place']>>;
  async function byCarrier(o: Placed, boxIds?: string[]) {
    const boxes = await kit.boxesOf(o.partId);
    const ids = boxIds ?? boxes.map((b) => b.id);
    await kit.prisma.subOrder.update({ where: { id: o.partId }, data: { way: 'carrier' } });
    await kit.prisma.parcel.updateMany({ where: { id: { in: ids } }, data: { way: 'carrier' } });
    return boxes.map((b) => b.id);
  }
  const one = async (card = 'pm_card_visa') => {
    const o = await kit.place(
      [{ item: await kit.offer('Tee', { dallas: 9 }), qty: 1 }],
      'card',
      card,
    );
    const [boxId] = await byCarrier(o);
    return { ...o, boxId: boxId ?? '' };
  };
  const buy = (boxId: string, c: LabelContext = ctx) =>
    requestLabel(c, { parcelId: boxId, size: SIZE, actor: sellerActor });
  const captures = (subOrderId: string) =>
    kit.prisma.paymentCapture.findMany({ where: { subOrderId } });
  const labelsOf = (parcelId: string) =>
    kit.prisma.shippingLabel.findMany({ where: { parcelId }, orderBy: { createdAt: 'asc' } });
  const buys = () => carrier.calls.filter((c) => c.method === 'buyLabel').length;
  const due = (labelId: string) =>
    kit.prisma.shippingLabel.update({
      where: { id: labelId },
      data: { nextTryAt: new Date(Date.now() - 1000) },
    });
  /** Every journal of the part and its labels has debit = credit. */
  async function ledgerBalanced(subOrderId: string) {
    const rows = await kit.prisma.$queryRaw<{ id: string; diff: bigint }[]>`
      SELECT j.id, (SUM(e.debit_minor) - SUM(e.credit_minor))::bigint AS diff
      FROM ledger.journal j JOIN ledger.entry e ON e.journal_id = j.id
      WHERE j.ref_id = ${subOrderId}::uuid
         OR j.ref_id IN (SELECT id FROM shipping.label WHERE sub_order_id = ${subOrderId}::uuid)
      GROUP BY j.id`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.diff !== 0n)).toEqual([]);
  }

  describe('what is paid (SH-T38)', () => {
    it('wallet only: a capture of 0, no card call, box packed', async () => {
      const o = await one();
      const sub = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
      await kit.prisma.subOrder.update({
        where: { id: o.partId },
        data: { walletPaidMinor: sub.totalMinor },
      });
      expect((await buy(o.boxId)).status).toBe('bought');
      const [capture] = await captures(o.partId);
      expect([capture?.amountMinor, capture?.status]).toEqual([0n, 'succeeded']);
      expect(capture?.idempotencyKey).toBe(`wallet-capture:${o.partId}`);
      await ledgerBalanced(o.partId);
    });

    it('card plus wallet: the card pays only the rest', async () => {
      const o = await one();
      const sub = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
      // As checkout does: the wallet pays $5.00, the card hold is the rest.
      await kit.prisma.subOrder.update({
        where: { id: o.partId },
        data: { walletPaidMinor: 500n },
      });
      await kit.prisma.paymentAuthorization.updateMany({
        where: { subOrderId: o.partId },
        data: { amountMinor: sub.totalMinor - 500n },
      });
      expect((await buy(o.boxId)).status).toBe('bought');
      const [capture] = await captures(o.partId);
      expect(capture?.amountMinor).toBe(sub.totalMinor - 500n);
      await ledgerBalanced(o.partId);
    });

    it('two carrier boxes: the second label charges nothing', async () => {
      const o = await kit.two();
      const [a, b] = await byCarrier(o);
      await buy(a ?? '');
      const before = await captures(o.partId);
      expect((await buy(b ?? '')).status).toBe('bought');
      expect(await captures(o.partId)).toEqual(before);
      const second = (await labelsOf(b ?? ''))[0];
      expect(second?.captureId).toBeNull();
      const part = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
      expect(part.status).toBe('packed');
      await ledgerBalanced(o.partId);
    });

    it('own staff then carrier: the pickup pays, the label charges nothing', async () => {
      const o = await kit.two();
      const [staffBox, carrierBox] = (await kit.boxesOf(o.partId)).map((b) => b.id);
      await byCarrier(o, [carrierBox ?? '']);
      await kit.pack(o.partId, staffBox);
      await kit.pickup(staffBox ?? '');
      expect(await captures(o.partId)).toHaveLength(1);
      expect((await buy(carrierBox ?? '')).status).toBe('bought');
      expect(await captures(o.partId)).toHaveLength(1);
      await ledgerBalanced(o.partId);
    });

    it('carrier then own staff: the label pays, the pickup charges nothing again', async () => {
      const o = await kit.two();
      const [staffBox, carrierBox] = (await kit.boxesOf(o.partId)).map((b) => b.id);
      await byCarrier(o, [carrierBox ?? '']);
      expect((await buy(carrierBox ?? '')).status).toBe('bought');
      const [capture] = await captures(o.partId);
      expect(capture?.parcelId).toBe(carrierBox);
      await kit.pack(o.partId, staffBox);
      await kit.pickup(staffBox ?? '');
      expect(await captures(o.partId)).toHaveLength(1);
      expect((await kit.boxesOf(o.partId)).map((b) => b.status)).toEqual(['picked_up', 'packed']);
      await ledgerBalanced(o.partId);
    });

    it('stock and box lines are untouched by a label', async () => {
      const o = await one();
      const linesBefore = await kit.prisma.parcelLine.findMany({ where: { parcelId: o.boxId } });
      const stockBefore = await kit.prisma.stock.findMany({ where: { warehouseId: kit.dallas } });
      await buy(o.boxId);
      expect(await kit.prisma.parcelLine.findMany({ where: { parcelId: o.boxId } })).toEqual(
        linesBefore,
      );
      expect(await kit.prisma.stock.findMany({ where: { warehouseId: kit.dallas } })).toEqual(
        stockBefore,
      );
    });

    it('an expired hold fails the label with nothing bought', async () => {
      const o = await one();
      await kit.prisma.paymentAuthorization.updateMany({
        where: { subOrderId: o.partId },
        data: { status: 'expired' },
      });
      const calls = buys();
      const out = await buy(o.boxId);
      expect([out.status, out.failureCode]).toEqual(['failed', 'authorization_expired']);
      expect(buys()).toBe(calls);
    });
  });

  describe('races (SH-T37)', () => {
    it('a double click gives one label and one capture', async () => {
      const o = await one();
      const calls = buys();
      const both = await Promise.allSettled([buy(o.boxId), buy(o.boxId)]);
      const labels = await labelsOf(o.boxId);
      expect(labels).toHaveLength(1);
      expect(await captures(o.partId)).toHaveLength(1);
      expect(buys() - calls).toBe(1);
      const refused = both.flatMap((r) => (r.status === 'rejected' ? [r.reason] : []));
      for (const err of refused) expect(err).toMatchObject({ code: 'LABEL_PENDING' });
    });

    it('get label against pack all at once: one wins, never both', async () => {
      const o = await kit.two();
      const [staffBox, carrierBox] = (await kit.boxesOf(o.partId)).map((b) => b.id);
      await byCarrier(o, [carrierBox ?? '']);
      const results = await Promise.allSettled([buy(carrierBox ?? ''), kit.pack(o.partId)]);
      // pack all refuses while a carrier box waits; whatever ran first, nothing is half packed.
      expect(results[1]?.status).toBe('rejected');
      const boxes = await kit.boxesOf(o.partId);
      expect(boxes.find((b) => b.id === staffBox)?.status).toBe('waiting');
    });

    it('get label against split at once: the box is split or labelled, not both', async () => {
      const o = await kit.place([
        { item: await kit.offer('Tee', { dallas: 9 }), qty: 2 },
        { item: await kit.offer('Mug', { dallas: 9 }), qty: 1 },
      ]);
      const [boxId] = await byCarrier(o);
      const detail = await kit.sellerOrders.get(kit.seller, o.partId);
      const line = detail.boxes[0]?.items[0];
      const results = await Promise.allSettled([
        buy(boxId ?? ''),
        kit.sellerOrders.split(
          kit.seller,
          o.partId,
          {
            expectedUpdatedAt: detail.updatedAt,
            boxId: boxId ?? '',
            items: [{ lineId: line?.lineId ?? '', qty: 1 }],
          },
          meta,
        ),
      ]);
      const boxes = await kit.prisma.parcel.findMany({
        where: { subOrderId: o.partId },
        orderBy: { boxNo: 'asc' },
      });
      const [label] = await labelsOf(boxId ?? '');
      // A split after the label would change a box whose label is bought: never. A split first
      // and then the label of the smaller box is right.
      if (results[0]?.status === 'fulfilled' && results[1]?.status === 'fulfilled') {
        expect(boxes[1]?.createdAt.getTime()).toBeLessThanOrEqual(label?.createdAt.getTime() ?? 0);
      } else {
        expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
      }
    });
  });

  describe('a crash between the steps (SH-T37, SH-T39, SH-T40)', () => {
    it('after the pending label, before the bank: the jobs finish with one capture', async () => {
      const o = await one();
      const out = await buy(o.boxId, { ...ctx, provider: new SilentCaptureProvider() });
      expect(out.status).toBe('pending');
      await kit.prisma.paymentCapture.update({
        where: { subOrderId: o.partId },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await settlePending({ prisma: kit.prisma, provider: kit.provider, logger });
      await due(out.labelId);
      await sweepCarrierLabels(ctx);
      expect((await labelsOf(o.boxId))[0]?.status).toBe('bought');
      expect(await captures(o.partId)).toHaveLength(1);
    });

    it('bank silent, then no: the label fails as declined, nothing bought', async () => {
      const o = await one('pm_card_captureDeclined');
      const calls = buys();
      const out = await buy(o.boxId, { ...ctx, provider: new SilentCaptureProvider() });
      await kit.prisma.paymentCapture.update({
        where: { subOrderId: o.partId },
        data: { nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await settlePending({ prisma: kit.prisma, provider: kit.provider, logger });
      await due(out.labelId);
      await sweepCarrierLabels(ctx);
      const [label] = await labelsOf(o.boxId);
      expect([label?.status, label?.failureCode]).toEqual(['failed', 'payment_declined']);
      expect(buys()).toBe(calls);
    });

    it('after the purchase, before saving: the look-up takes it over, one purchase', async () => {
      const o = await one();
      carrier.lose = true;
      const out = await buy(o.boxId).finally(() => {
        carrier.lose = false;
      });
      expect(out.status).toBe('buying');
      const calls = buys();
      // While the answer is unknown nothing is bought again.
      expect((await buy(o.boxId).catch((e: unknown) => e)) as object).toMatchObject({
        code: 'LABEL_PENDING',
      });
      await due(out.labelId);
      expect((await lookUpBuyingLabel(ctx, out.labelId)).status).toBe('bought');
      expect(buys()).toBe(calls);
      expect((await kit.boxesOf(o.partId))[0]?.status).toBe('packed');
    });

    it('after saving, before the file copy: the job copies the file', async () => {
      const o = await one();
      failPut = true;
      const out = await buy(o.boxId).finally(() => {
        failPut = false;
      });
      expect(out.status).toBe('bought');
      expect((await labelsOf(o.boxId))[0]?.fileKey).toBeNull();
      expect(await copyLabelFile(ctx, out.labelId)).toBe(true);
      expect((await labelsOf(o.boxId))[0]?.fileKey).toBe(`carrier-labels/${out.labelId}.pdf`);
    });
  });

  describe('void and switch (SH-T49, SH-T53)', () => {
    it('a new label after a void charges nothing again', async () => {
      const o = await one();
      await buy(o.boxId);
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      expect((await buy(o.boxId)).status).toBe('bought');
      expect(await captures(o.partId)).toHaveLength(1);
      await ledgerBalanced(o.partId);
    });

    it('a void refused keeps the cost booked', async () => {
      const o = await one();
      const order = await kit.prisma.order.findUniqueOrThrow({ where: { id: o.order.id } });
      const address =
        typeof order.shippingAddress === 'object' && order.shippingAddress !== null
          ? order.shippingAddress
          : {};
      await kit.prisma.order.update({
        where: { id: o.order.id },
        data: { shippingAddress: { ...address, line2: 'fake:void_refused' } },
      });
      const out = await buy(o.boxId);
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      const types = await kit.prisma.ledgerJournal.findMany({
        where: { refId: out.labelId },
        select: { type: true },
      });
      expect(types.map((t) => t.type)).toEqual(['carrier_label']);
    });

    it('after "own staff" the box is in the pool and the pickup does not charge again', async () => {
      const o = await one();
      await buy(o.boxId);
      await requestLabelVoid(ctx, o.boxId, sellerActor);
      const staff = { type: 'staff' as const, accountId: kit.staff.accountId };
      await kit.prisma.$transaction((tx) => switchToOwnStaff(tx, o.boxId, staff, 'carrier down'));
      await kit.pack(o.partId);
      await kit.pickup(o.boxId);
      expect((await kit.boxesOf(o.partId))[0]?.status).toBe('picked_up');
      expect(await captures(o.partId)).toHaveLength(1);
      await ledgerBalanced(o.partId);
    });
  });

  describe('admin cancel (SH-T45, SH-T47)', () => {
    it('refunds the whole part with shipping and tax, and voids the label', async () => {
      const o = await one();
      await buy(o.boxId);
      const sub = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
      const admin: Actor = {
        accountId: kit.staff.accountId,
        plane: 'staff',
        grants: [],
      };
      await kit.adminOrders.cancel(
        admin,
        o.partId,
        adminCancelRequestSchema.parse({
          expectedUpdatedAt: sub.updatedAt.toISOString(),
          reason: 'damaged',
          note: 'carrier label test',
        }),
        meta,
      );
      const refund = await kit.prisma.paymentRefund.findFirstOrThrow({
        where: { subOrderId: o.partId },
      });
      expect(refund.amountMinor).toBe(sub.totalMinor - sub.walletPaidMinor);
      expect((await labelsOf(o.boxId))[0]?.status).toBe('void_pending');
    });

    it('a part not charged yet is released as today (void of the hold)', async () => {
      const o = await one();
      const sub = await kit.prisma.subOrder.findUniqueOrThrow({ where: { id: o.partId } });
      await kit.adminOrders.cancel(
        { accountId: kit.staff.accountId, plane: 'staff', grants: [] },
        o.partId,
        adminCancelRequestSchema.parse({
          expectedUpdatedAt: sub.updatedAt.toISOString(),
          reason: 'damaged',
          note: 'carrier label test',
        }),
        meta,
      );
      expect(await kit.prisma.paymentRefund.count({ where: { subOrderId: o.partId } })).toBe(0);
      const auth = await kit.prisma.paymentAuthorization.findFirstOrThrow({
        where: { subOrderId: o.partId },
      });
      expect(['void_pending', 'voided']).toContain(auth.status);
    });
  });

  describe('permissions (SH-T37)', () => {
    let other: BoxesKit;
    beforeAll(async () => {
      other = await createBoxesKit('itest-sh4a-other');
    });
    afterAll(() => other.close());

    const service = () =>
      new SellerOrdersService(
        kit.prisma as PrismaService,
        kit.payments,
        kit.stock,
        undefined,
        undefined,
        undefined,
        undefined,
        new LabelOperationsService(
          kit.prisma as PrismaService,
          {
            saveFile: async () => undefined,
            deleteFile: async () => true,
            createViewUrl: async (key: string) => `https://files.test/${key}`,
          },
          kit.provider,
          { provider: 'fake', sender: SENDER },
        ),
      );

    it("another shop's box is not found (404)", async () => {
      const o = await one();
      const { updatedAt } = await kit.sellerOrders.get(kit.seller, o.partId);
      const err = await service()
        .requestLabel(other.seller, o.partId, o.boxId, { ...SIZE, expectedUpdatedAt: updatedAt })
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'ORDER_NOT_FOUND', status: 404 });
      expect(await labelsOf(o.boxId)).toEqual([]);
    });

    it('a seller without the permission is refused', async () => {
      const o = await one();
      const none: Actor = { ...kit.seller, grants: [] };
      const err = await service()
        .labelFile(none, o.partId, o.boxId)
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ message: expect.stringContaining('not authorized') });
    });

    it('the shop-scoped grant of an onboarded seller works', async () => {
      const o = await one();
      const { updatedAt } = await kit.sellerOrders.get(kit.seller, o.partId);
      const detail = await service().requestLabel(kit.seller, o.partId, o.boxId, {
        ...SIZE,
        expectedUpdatedAt: updatedAt,
      });
      expect(detail.boxes[0]?.label?.status).toBe('bought');
    });

    it('a stale version is refused (CONFLICT)', async () => {
      const o = await one();
      const err = await service()
        .requestLabel(kit.seller, o.partId, o.boxId, {
          ...SIZE,
          expectedUpdatedAt: new Date(0).toISOString(),
        })
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ code: 'CONFLICT' });
    });
  });

  describe('carrier off (SH-T32)', () => {
    it('CARRIER_PROVIDER=none answers 409 and the job only waits', async () => {
      const o = await one();
      const off: LabelContext = { ...ctx, carrier: null, sender: null };
      expect(await buy(o.boxId, off).catch((e: unknown) => e)).toMatchObject({
        code: 'CARRIER_NOT_AVAILABLE',
      });
      const result = await sweepCarrierLabels(off);
      expect(result.bought).toBe(0);
    });
  });

  it('writes no name, address, phone or key to the log', () => {
    const all = lines.join('\n');
    for (const secret of ['Test Buyer', '123 Main St', '78701', SENDER.phone, 'shippo_']) {
      expect(all).not.toContain(secret);
    }
    expect(randomUUID()).toBeTruthy();
  });
});
