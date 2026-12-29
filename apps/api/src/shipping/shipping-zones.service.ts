import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  usStateSchema,
  type CreateShippingZoneRequest,
  type ShippingAdminView,
  type ShippingZoneView,
  type UpdateShippingSettingsRequest,
  type UpdateShippingZoneRequest,
} from '@shopnetic/contracts';
import { Prisma, type ShippingZone } from '@shopnetic/db';
import type { CarrierConfig } from '@shopnetic/payments';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/app-error.js';
import { CARRIER_CONFIG } from '../payment/label-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PLATFORM_SHIPPING_ID } from './shipping-price.service.js';

interface RequestMeta {
  ip?: string;
  correlationId?: string;
}
type Area = Pick<CreateShippingZoneRequest, 'states' | 'zipPrefixes'>;
type Editors = ReadonlyMap<string, string | null>;

/** Admin side of shipping zones and settings (plan/50 SH-T2). */
@Injectable()
export class ShippingZonesService {
  private readonly carrierAvailable: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() @Inject(CARRIER_CONFIG) carrier?: CarrierConfig,
  ) {
    this.carrierAvailable = carrier !== undefined && carrier.provider !== 'none';
  }

  /** plan/50 SH-T29: no zone becomes a carrier zone while there is no carrier. Kept as it is: fine. */
  private assertWay(
    way: ShippingZone['way'] | undefined,
    before: ShippingZone['way'] | null,
  ): void {
    if (way === 'carrier' && before !== 'carrier' && !this.carrierAvailable) {
      throw new AppError('CARRIER_NOT_AVAILABLE', 409, { detail: 'no carrier is set up' });
    }
  }

  async getAll(): Promise<ShippingAdminView> {
    const [zones, settings] = await Promise.all([
      this.prisma.shippingZone.findMany({
        where: { archivedAt: null },
        orderBy: [{ isRest: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.platformShipping.findUniqueOrThrow({ where: { id: PLATFORM_SHIPPING_ID } }),
    ]);
    const editors = await this.editors([...zones, settings].map((r) => r.updatedBy));
    return {
      carrierAvailable: this.carrierAvailable,
      zones: zones.map((z) => toView(z, editors)),
      settings: {
        returnPickupMinor: Number(settings.flatRateMinor),
        defaultWeightG: settings.defaultWeightG,
        labelMaxMinor: Number(settings.labelMaxMinor),
        updatedBy: editorOf(settings.updatedBy, editors),
        updatedAt: settings.updatedAt.toISOString(),
      },
    };
  }

  async create(
    input: CreateShippingZoneRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShippingZoneView> {
    this.assertWay(input.way, null);
    const zone = await this.locked(async (tx) => {
      await assertAreaFree(tx, input);
      const created = await tx.shippingZone.create({
        data: { ...toData(input), updatedBy: actor.accountId },
      });
      await this.record(tx, 'created', created.id, null, toSnapshot(created), actor, meta);
      return created;
    });
    return this.view(zone);
  }

  async update(
    id: string,
    { expectedUpdatedAt, ...input }: UpdateShippingZoneRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShippingZoneView> {
    const zone = await this.locked(async (tx) => {
      const current = await tx.shippingZone.findFirst({ where: { id, archivedAt: null } });
      if (!current) throw new AppError('NOT_FOUND', 404, { detail: 'zone not found' });
      if (Date.parse(expectedUpdatedAt) !== current.updatedAt.getTime()) {
        throw AppError.conflict('CONFLICT', 'zone changed since it was loaded');
      }
      this.assertWay(input.way, current.way);
      // The rest zone is whatever no other zone names, so it never has an area of its own (SH-P2).
      if (current.isRest !== (input.states.length + input.zipPrefixes.length === 0)) {
        throw AppError.validation([
          { field: 'states', rule: 'custom', message: 'errors.field.custom' },
        ]);
      }
      await assertAreaFree(tx, input, id);
      const after = await tx.shippingZone.update({
        where: { id },
        data: { ...toData(input), updatedBy: actor.accountId },
      });
      await this.record(tx, 'updated', id, toSnapshot(current), toSnapshot(after), actor, meta);
      return after;
    });
    return this.view(zone);
  }

  async archive(id: string, actor: Actor, meta: RequestMeta): Promise<{ id: string }> {
    await this.locked(async (tx) => {
      const current = await tx.shippingZone.findFirst({ where: { id, archivedAt: null } });
      if (!current) throw new AppError('NOT_FOUND', 404, { detail: 'zone not found' });
      if (current.isRest) {
        throw AppError.conflict('CONFLICT', 'the rest zone cannot be deleted');
      }
      const zone = await tx.shippingZone.update({
        where: { id },
        data: { archivedAt: new Date(), updatedBy: actor.accountId },
      });
      await this.record(tx, 'archived', id, toSnapshot(zone), null, actor, meta);
    });
    return { id };
  }

  /** Undo of a delete. Refused when another zone has taken one of its areas since. */
  async restore(id: string, actor: Actor, meta: RequestMeta): Promise<ShippingZoneView> {
    const zone = await this.locked(async (tx) => {
      const current = await tx.shippingZone.findFirst({ where: { id, archivedAt: { not: null } } });
      if (!current) throw new AppError('NOT_FOUND', 404, { detail: 'deleted zone not found' });
      await assertAreaFree(tx, current);
      const restored = await tx.shippingZone.update({
        where: { id },
        data: { archivedAt: null, updatedBy: actor.accountId },
      });
      await this.record(tx, 'restored', id, null, toSnapshot(restored), actor, meta);
      return restored;
    });
    return this.view(zone);
  }

  async updateSettings(
    input: UpdateShippingSettingsRequest,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<ShippingAdminView['settings']> {
    await this.prisma.$transaction(async (tx) => {
      // Lock the row: two staff saving at once must not both pass the stale check.
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM orders.platform_shipping WHERE id = ${PLATFORM_SHIPPING_ID} FOR UPDATE`,
      );
      const current = await tx.platformShipping.findUniqueOrThrow({
        where: { id: PLATFORM_SHIPPING_ID },
      });
      if (Date.parse(input.expectedUpdatedAt) !== current.updatedAt.getTime()) {
        throw AppError.conflict('CONFLICT', 'shipping settings changed since they were loaded');
      }
      const old = {
        returnPickupMinor: Number(current.flatRateMinor),
        defaultWeightG: current.defaultWeightG,
        labelMaxMinor: Number(current.labelMaxMinor),
      };
      // The label limit is left out by screens from before SH4b: then it stays (plan/50 SH-T43).
      const after = {
        returnPickupMinor: input.returnPickupMinor,
        defaultWeightG: input.defaultWeightG,
        labelMaxMinor: input.labelMaxMinor ?? old.labelMaxMinor,
      };
      if (
        old.returnPickupMinor === after.returnPickupMinor &&
        old.defaultWeightG === after.defaultWeightG &&
        old.labelMaxMinor === after.labelMaxMinor
      ) {
        return; // nothing changed: no write, no audit row
      }
      await tx.platformShipping.update({
        where: { id: PLATFORM_SHIPPING_ID },
        data: {
          flatRateMinor: BigInt(after.returnPickupMinor),
          defaultWeightG: after.defaultWeightG,
          labelMaxMinor: BigInt(after.labelMaxMinor),
          updatedBy: actor.accountId,
        },
      });
      await this.audit.record(
        {
          actorAccountId: actor.accountId,
          action: 'orders.shipping_settings_updated',
          targetType: 'platform_shipping',
          targetId: String(PLATFORM_SHIPPING_ID),
          before: old,
          after,
          ...meta,
        },
        tx,
      );
    });
    return (await this.getAll()).settings;
  }

  /** One zone change at a time: "an area belongs to one live zone" spans rows, so no row lock does. */
  private locked<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('shipping.zone'))) AS l`;
      return work(tx);
    });
  }

  private async record(
    tx: Prisma.TransactionClient,
    what: 'created' | 'updated' | 'archived' | 'restored',
    id: string,
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
    actor: Actor,
    meta: RequestMeta,
  ): Promise<void> {
    await this.audit.record(
      {
        actorAccountId: actor.accountId,
        action: `shipping.zone_${what}`,
        targetType: 'shipping_zone',
        targetId: id,
        ...(before ? { before } : {}),
        ...(after ? { after } : {}),
        ...meta,
      },
      tx,
    );
  }

  private async editors(ids: readonly (string | null)[]): Promise<Editors> {
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: [...new Set(ids.filter((id) => id !== null))] } },
      select: { id: true, email: true },
    });
    return new Map(accounts.map((a) => [a.id, a.email]));
  }

  private async view(zone: ShippingZone): Promise<ShippingZoneView> {
    return toView(zone, await this.editors([zone.updatedBy]));
  }
}

async function assertAreaFree(
  tx: Prisma.TransactionClient,
  area: { states: readonly string[]; zipPrefixes: readonly string[] },
  exceptId?: string,
): Promise<void> {
  const others = await tx.shippingZone.findMany({
    where: {
      archivedAt: null,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      OR: [
        { states: { hasSome: [...area.states] } },
        { zipPrefixes: { hasSome: [...area.zipPrefixes] } },
      ],
    },
    select: { name: true, states: true, zipPrefixes: true },
  });
  // `field` is the area and `message` the zone that has it, so the form can name both.
  const taken = others.flatMap((z) =>
    [
      ...area.states.filter((s) => z.states.includes(s)),
      ...area.zipPrefixes.filter((p) => z.zipPrefixes.includes(p)),
    ].map((field) => ({ field, rule: 'taken', message: z.name })),
  );
  if (taken.length > 0) {
    throw new AppError('ZONE_AREA_TAKEN', 409, {
      detail: 'an area belongs to another zone',
      fields: taken,
    });
  }
}

function toData({
  way,
  ...input
}: CreateShippingZoneRequest): Omit<Prisma.ShippingZoneCreateInput, 'isRest'> {
  return {
    ...input,
    // Left out: the column default (own staff) on create, unchanged on update.
    ...(way === undefined ? {} : { way }),
    baseFeeMinor: BigInt(input.baseFeeMinor),
    extraKgMinor: BigInt(input.extraKgMinor),
    freeOverMinor: input.freeOverMinor === null ? null : BigInt(input.freeOverMinor),
  };
}

function toSnapshot(z: ShippingZone): CreateShippingZoneRequest & Pick<ShippingZone, 'way'> {
  return {
    name: z.name,
    ...toArea(z),
    delivers: z.delivers,
    way: z.way,
    baseFeeMinor: Number(z.baseFeeMinor),
    baseWeightG: z.baseWeightG,
    extraKgMinor: Number(z.extraKgMinor),
    freeOverMinor: z.freeOverMinor === null ? null : Number(z.freeOverMinor),
    daysMin: z.daysMin,
    daysMax: z.daysMax,
  };
}

const toArea = (z: ShippingZone): Area => ({
  states: z.states.map((s) => usStateSchema.parse(s)),
  zipPrefixes: z.zipPrefixes,
});

function toView(z: ShippingZone, editors: Editors): ShippingZoneView {
  return {
    ...toSnapshot(z),
    id: z.id,
    isRest: z.isRest,
    updatedBy: editorOf(z.updatedBy, editors),
    updatedAt: z.updatedAt.toISOString(),
  };
}

const editorOf = (id: string | null, editors: Editors): ShippingZoneView['updatedBy'] =>
  id === null ? null : { id, email: editors.get(id) ?? null };
