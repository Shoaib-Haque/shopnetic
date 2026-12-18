import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Role, ROLE_PERMISSIONS, Permission, type Actor } from '@shopnetic/auth';
import {
  adminLabelListQuerySchema,
  carrierBillSchema,
  type CreateShippingZoneRequest,
} from '@shopnetic/contracts';
import { FakeCarrierProvider, requestLabel, type LabelContext } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { REQUIRE_PERMISSION } from '../auth/require-permission.decorator.js';
import { LabelOperationsService } from '../payment/label-operations.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LabelsAdminController } from '../shipping/labels-admin.controller.js';
import { LabelsAdminService } from '../shipping/labels-admin.service.js';
import { ShippingZonesService } from '../shipping/shipping-zones.service.js';
import { createBoxesKit, type BoxesKit } from './boxes-test-kit.js';

const hasDb = Boolean(process.env['DATABASE_URL']);
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };
const SIZE = { weightG: 900, lengthMm: 300, widthMm: 200, heightMm: 100 };
const SENDER = { email: 'labels@shopnetic.test', phone: '+15550100100' };
const caught = (p: Promise<unknown>): Promise<unknown> => p.catch((e: unknown) => e);

/** The screens of plan/50 SH4b, seen from the API: zone way, no cash, what the JSON shows, admin. */
describe.skipIf(!hasDb)('Carrier screens, plan/50 SH4b (integration)', () => {
  let kit: BoxesKit;
  let ctx: LabelContext;
  let px: PrismaService;
  let zonesOn: ShippingZonesService;
  let zonesOff: ShippingZonesService;
  let admin: LabelsAdminService;
  let staffActor: Actor;
  const zoneIds: string[] = [];

  const zoneBody = (patch: Partial<CreateShippingZoneRequest> = {}): CreateShippingZoneRequest => ({
    name: `Austin ${randomUUID().slice(0, 6)}`,
    states: [],
    zipPrefixes: ['787'],
    delivers: true,
    baseFeeMinor: 599,
    baseWeightG: 1000,
    extraKgMinor: 100,
    freeOverMinor: null,
    daysMin: 1,
    daysMax: 3,
    ...patch,
  });
  const carrierZone = async () => {
    const zone = await zonesOn.create(zoneBody({ way: 'carrier' }), staffActor, {});
    zoneIds.push(zone.id);
    return zone;
  };

  beforeAll(async () => {
    kit = await createBoxesKit('itest-sh4b');
    // The kit hands out a PrismaClient; the services take the Nest wrapper of the same client.
    px = kit.prisma as PrismaService;
    ctx = {
      prisma: kit.prisma,
      provider: kit.provider,
      logger: quiet,
      carrier: new FakeCarrierProvider(),
      sender: SENDER,
      files: { put: async () => undefined, remove: async () => undefined },
    };
    zonesOn = new ShippingZonesService(px, new AuditService(px), {
      provider: 'fake',
      sender: SENDER,
    });
    zonesOff = new ShippingZonesService(px, new AuditService(px), { provider: 'none' });
    admin = new LabelsAdminService(
      px,
      new LabelOperationsService(
        px,
        {
          saveFile: async () => undefined,
          deleteFile: async () => true,
          createViewUrl: async (key: string) => `https://files.test/${key}`,
        },
        ctx.provider,
        { provider: 'fake', sender: SENDER },
      ),
    );
    staffActor = {
      accountId: kit.staff.accountId,
      plane: 'staff',
      grants: [
        {
          role: Role.ADMIN,
          scopeType: 'global',
          scopeId: null,
          permissions: ROLE_PERMISSIONS[Role.ADMIN],
        },
      ],
    };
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
  afterEach(async () => {
    await kit.prisma.shippingZone.deleteMany({ where: { id: { in: zoneIds.splice(0) } } });
  });
  afterAll(() => kit.close());

  describe('zone way (SH-T54)', () => {
    it('saves the way with an audit row; a zone without way stays own staff', async () => {
      const zone = await carrierZone();
      expect(zone.way).toBe('carrier');
      const audit = await kit.prisma.auditEvent.findFirst({
        where: { targetId: zone.id },
        orderBy: { createdAt: 'desc' },
      });
      expect(JSON.stringify(audit?.after)).toContain('carrier');
      const plain = await zonesOn.create(zoneBody({ zipPrefixes: ['788'] }), staffActor, {});
      zoneIds.push(plain.id);
      expect(plain.way).toBe('own_staff');
    });

    it('refuses carrier while the provider is none (CARRIER_NOT_AVAILABLE)', async () => {
      const err = await caught(zonesOff.create(zoneBody({ way: 'carrier' }), staffActor, {}));
      expect(err).toMatchObject({ code: 'CARRIER_NOT_AVAILABLE', status: 409 });
      const view = await zonesOff.getAll();
      expect(view.carrierAvailable).toBe(false);
      expect((await zonesOn.getAll()).carrierAvailable).toBe(true);
    });

    it('a placed order keeps its way after the zone changes', async () => {
      const zone = await carrierZone();
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }]);
      expect((await kit.boxesOf(o.partId))[0]?.way).toBe('carrier');
      await zonesOn.update(
        zone.id,
        { ...zoneBody({ way: 'own_staff' }), expectedUpdatedAt: zone.updatedAt },
        staffActor,
        {},
      );
      expect((await kit.boxesOf(o.partId))[0]?.way).toBe('carrier');
    });
  });

  describe('no cash in a carrier zone (SH-T54)', () => {
    it('the checkout says carrier_zone and checkout groups say carrier', async () => {
      await carrierZone();
      const { view } = await kit.openCheckout([
        { item: await kit.offer('Tee', { dallas: 5 }), qty: 1 },
      ]);
      expect(view.cod).toBe('carrier_zone');
      expect(view.groups[0]?.way).toBe('carrier');
    });

    it('refuses cash at placement when the zone turned carrier after the checkout opened', async () => {
      const { buyerId, view } = await kit.openCheckout([
        { item: await kit.offer('Tee', { dallas: 5 }), qty: 1 },
      ]);
      expect(view.cod).toBe('available');
      await carrierZone();
      await kit.checkout.holdStock(buyerId, view.id);
      const err = await caught(
        kit.checkout.placeOrder(buyerId, view.id, randomUUID(), {
          paymentMethodType: 'cod',
          expectedGrandTotalMinor: (await kit.checkout.getSession(buyerId, view.id))
            .grandTotalMinor,
        }),
      );
      expect(err).toMatchObject({ code: 'COD_NOT_AVAILABLE', status: 409 });
      // The screen stays usable: the session can still be read and paid by card.
      const again = await kit.checkout.getSession(buyerId, view.id);
      expect(again.cod).toBe('carrier_zone');
    });
  });

  describe('what seller and buyer see', () => {
    it('never the label cost or the limit; the buyer sees the carrier and no cancel once charged', async () => {
      await carrierZone();
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }]);
      const [box] = await kit.boxesOf(o.partId);
      if (!box) throw new Error('no box');
      const before = await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
      expect(before.subOrders[0]?.canCancel).toBe(true);
      expect(before.subOrders[0]?.paidNoCancel).toBe(false);

      await requestLabel(ctx, {
        parcelId: box.id,
        size: SIZE,
        actor: { type: 'seller', accountId: kit.seller.accountId },
      });

      const seller = await kit.sellerOrders.get(kit.seller, o.partId);
      const buyer = await kit.buyerOrders.getMyOrderByNumber(o.buyerId, o.order.orderNumber);
      for (const json of [JSON.stringify(seller), JSON.stringify(buyer)]) {
        expect(json).not.toMatch(/costMinor|labelMaxMinor|label_max/);
      }
      expect(seller.boxes[0]?.label?.status).toBe('bought');
      const part = buyer.subOrders[0];
      expect(part?.boxes[0]?.way).toBe('carrier');
      expect(part?.boxes[0]?.trackingNo).toBeTruthy();
      expect(part?.boxes[0]?.deliveryCode).toBeNull();
      expect(part?.canCancel).toBe(false);
      expect(part?.paidNoCancel).toBe(true);
    });
  });

  describe('admin labels (SH-T55)', () => {
    it('bill: 0 refused by the schema, above owed refused, the right amount lowers owed', async () => {
      await carrierZone();
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }]);
      const [box] = await kit.boxesOf(o.partId);
      if (!box) throw new Error('no box');
      await requestLabel(ctx, {
        parcelId: box.id,
        size: SIZE,
        actor: { type: 'seller', accountId: kit.seller.accountId },
      });
      const owed = (await admin.list(adminLabelListQuerySchema.parse({}))).owedMinor;
      expect(owed).toBeGreaterThan(0);
      expect(carrierBillSchema.safeParse({ amountMinor: 0, reference: 'B-0' }).success).toBe(false);
      const above = await caught(
        admin.bill({ amountMinor: owed + 1, reference: 'B-1', note: '' }, staffActor),
      );
      expect(above).toMatchObject({ code: 'CARRIER_BILL_ABOVE_OWED', status: 422 });
      await admin.bill({ amountMinor: 1, reference: 'B-2', note: '' }, staffActor);
      expect((await admin.list(adminLabelListQuerySchema.parse({}))).owedMinor).toBe(owed - 1);
    });

    it('correction both ways moves what is owed', async () => {
      await carrierZone();
      const o = await kit.place([{ item: await kit.offer('Tee', { dallas: 5 }), qty: 1 }]);
      const [box] = await kit.boxesOf(o.partId);
      if (!box) throw new Error('no box');
      const out = await requestLabel(ctx, {
        parcelId: box.id,
        size: SIZE,
        actor: { type: 'seller', accountId: kit.seller.accountId },
      });
      const owed = async () => (await admin.list(adminLabelListQuerySchema.parse({}))).owedMinor;
      const start = await owed();
      await admin.correction(
        out.labelId,
        { amountMinor: 250, reference: 'ADJ-1', note: '' },
        staffActor,
      );
      expect(await owed()).toBe(start + 250);
      await admin.correction(
        out.labelId,
        { amountMinor: -100, reference: 'ADJ-2', note: '' },
        staffActor,
      );
      expect(await owed()).toBe(start + 150);
    });

    it('the routes ask for shipping:labels:read and shipping:manage; others do not have them', () => {
      const permissionOf = (method: keyof LabelsAdminController): unknown =>
        Reflect.getMetadata(REQUIRE_PERMISSION, LabelsAdminController.prototype[method]);
      expect(permissionOf('list')).toMatchObject({ permission: Permission.SHIPPING_LABELS_READ });
      for (const m of ['void', 'correction', 'bill', 'ownStaff'] as const) {
        expect(permissionOf(m)).toMatchObject({ permission: Permission.SHIPPING_MANAGE });
      }
      for (const role of [Role.SERVICE_ADMIN, Role.SELLER, Role.BUYER]) {
        expect(ROLE_PERMISSIONS[role]).not.toContain(Permission.SHIPPING_LABELS_READ);
        expect(ROLE_PERMISSIONS[role]).not.toContain(Permission.SHIPPING_MANAGE);
      }
    });
  });
});
