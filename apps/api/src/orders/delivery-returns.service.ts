import { timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Actor } from '@shopnetic/auth';
import {
  DELIVERY_ATTEMPT_GAP_HOURS,
  DELIVERY_CODE_MAX_TRIES,
  addressViewSchema,
  warehouseAddressSchema,
  type AttemptReturnFailedRequest,
  type DeliveryReturn,
  type DeliveryReturnListQuery,
  type DeliveryReturnPage,
} from '@shopnetic/contracts';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { AppError } from '../common/app-error.js';
import { SecretBoxService } from '../crypto/secret-box.service.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MINE_STATUSES = ['pickup_assigned', 'in_transit'] as const;
const MAX_RETURN_PICKUP_ATTEMPTS = 3;

function lineTitle(snapshot: unknown): string {
  if (snapshot && typeof snapshot === 'object') {
    const rec = snapshot as Record<string, unknown>;
    if (typeof rec['en'] === 'string' && rec['en']) return rec['en'];
    for (const v of Object.values(rec)) {
      if (typeof v === 'string' && v) return v;
    }
  }
  return 'Item';
}

function attemptAllowedAt(lastAttemptAt: Date): Date {
  return new Date(lastAttemptAt.getTime() + DELIVERY_ATTEMPT_GAP_HOURS * 3_600_000);
}

const returnInclude = {
  order: {
    select: {
      orderNumber: true,
      shippingAddress: true,
    },
  },
  subOrder: {
    select: {
      sellerNameSnapshot: true,
      sellerId: true,
    },
  },
  lines: {
    include: { orderLine: { select: { titleSnapshot: true } } },
    orderBy: { createdAt: 'asc' },
  },
  attempts: {
    orderBy: { attemptNo: 'asc' },
  },
} satisfies Prisma.ReturnRequestInclude;

type ReturnRow = Prisma.ReturnRequestGetPayload<{ include: typeof returnInclude }>;

@Injectable()
export class DeliveryReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
  ) {}

  async list(actor: Actor, query: DeliveryReturnListQuery): Promise<DeliveryReturnPage> {
    const poolWhere: Prisma.ReturnRequestWhereInput = {
      status: 'approved',
      assignedTo: null,
    };
    const mineWhere: Prisma.ReturnRequestWhereInput = {
      status: { in: [...MINE_STATUSES] },
      assignedTo: actor.accountId,
    };
    const where = query.view === 'mine' ? mineWhere : poolWhere;

    const [rows, poolCount, mineCount] = await Promise.all([
      this.prisma.returnRequest.findMany({
        where,
        take: query.limit + 1,
        ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: returnInclude,
      }),
      this.prisma.returnRequest.count({ where: poolWhere }),
      this.prisma.returnRequest.count({ where: mineWhere }),
    ]);

    const hasMore = rows.length > query.limit;
    const slice = hasMore ? rows.slice(0, query.limit) : rows;
    const sellerIds = [...new Set(slice.map((r) => r.sellerId))];
    const warehouses =
      sellerIds.length > 0
        ? await this.prisma.warehouse.findMany({
            where: { sellerId: { in: sellerIds }, deletedAt: null },
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            select: { sellerId: true, address: true },
          })
        : [];
    const sellerAddressMap = new Map<string, ReturnType<typeof warehouseAddressSchema.parse>>();
    for (const w of warehouses) {
      if (sellerAddressMap.has(w.sellerId)) continue;
      const parsed = warehouseAddressSchema.safeParse(w.address);
      if (parsed.success) sellerAddressMap.set(w.sellerId, parsed.data);
    }

    return {
      data: slice.map((r) =>
        this.toView(r, sellerAddressMap.get(r.sellerId) ?? null, actor.accountId),
      ),
      nextCursor: hasMore ? (slice[slice.length - 1]?.id ?? null) : null,
      counts: { pool: poolCount, mine: mineCount },
    };
  }

  async get(actor: Actor, id: string): Promise<DeliveryReturn> {
    const row = await this.prisma.returnRequest.findUnique({
      where: { id },
      include: returnInclude,
    });
    if (!row) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const inPool = row.status === 'approved' && row.assignedTo === null;
    const isMine = row.assignedTo === actor.accountId;
    if (!inPool && !isMine) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { sellerId: row.sellerId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      select: { address: true },
    });
    const parsedAddr = warehouse ? warehouseAddressSchema.safeParse(warehouse.address) : null;
    return this.toView(row, parsedAddr?.success ? parsedAddr.data : null, actor.accountId);
  }

  async take(actor: Actor, id: string, meta: RequestMeta): Promise<DeliveryReturn> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${id}::uuid FOR UPDATE`,
      );
      const ret = await tx.returnRequest.findUnique({
        where: { id },
        select: { id: true, status: true, assignedTo: true, orderId: true, subOrderId: true },
      });
      if (!ret) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      if (ret.assignedTo === actor.accountId && ret.status === 'pickup_assigned') {
        return;
      }
      if (ret.status !== 'approved' || ret.assignedTo !== null) {
        throw AppError.conflict('CONFLICT', 'Return pickup already taken or not available');
      }
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: 'pickup_assigned',
          assignedTo: actor.accountId,
          assignedAt: now,
        },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: 'return.pickup_assigned',
          payload: { staffAccountId: actor.accountId },
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.return_take',
          targetType: 'return_request',
          targetId: id,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(actor, id);
  }

  async release(actor: Actor, id: string, meta: RequestMeta): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockMine(tx, actor, id);
      if (ret.status !== 'pickup_assigned') {
        throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
      }
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: 'approved',
          assignedTo: null,
          assignedAt: null,
        },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: 'return.pickup_released',
          payload: {},
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.return_release',
          targetType: 'return_request',
          targetId: id,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
  }

  async attemptFailed(
    actor: Actor,
    id: string,
    body: AttemptReturnFailedRequest,
    meta: RequestMeta,
  ): Promise<DeliveryReturn> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockMine(tx, actor, id);
      if (ret.status !== 'pickup_assigned') {
        throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
      }
      // Same gap rule as parcel attempts (OL-6): stops three quick taps from cancelling a return.
      const lastAttempt = await tx.returnAttempt.findFirst({
        where: { returnId: id },
        orderBy: { attemptNo: 'desc' },
        select: { createdAt: true },
      });
      if (lastAttempt && attemptAllowedAt(lastAttempt.createdAt) > now) {
        throw AppError.conflict('ATTEMPT_TOO_SOON', 'the last attempt was a short time ago');
      }
      const nextAttemptNo = ret.attemptCount + 1;
      const isCancelled = nextAttemptNo >= MAX_RETURN_PICKUP_ATTEMPTS;

      await tx.returnAttempt.create({
        data: {
          returnId: id,
          attemptNo: nextAttemptNo,
          staffAccountId: actor.accountId,
          reason: body.reason,
          note: body.note || null,
        },
      });

      await tx.returnRequest.update({
        where: { id },
        data: {
          attemptCount: nextAttemptNo,
          codeTries: 0,
          ...(isCancelled ? { status: 'cancelled', cancelledAt: now } : {}),
        },
      });

      if (isCancelled) {
        await tx.returnLine.updateMany({
          where: { returnId: id, isOpen: true },
          data: { isOpen: false },
        });
      }

      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: isCancelled ? 'return.cancelled' : 'return.pickup_attempt_failed',
          payload: { attemptNo: nextAttemptNo, reason: body.reason, cancelled: isCancelled },
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });

      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: id,
          eventType: DomainEvent.RETURN_PICKUP_FAILED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: id,
            returnNumber: ret.returnNumber,
            attemptNo: nextAttemptNo,
            reason: body.reason,
            cancelled: isCancelled,
          },
        },
      });

      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: isCancelled ? 'orders.return_pickup_cancelled' : 'orders.return_pickup_failed',
          targetType: 'return_request',
          targetId: id,
          after: { attemptNo: nextAttemptNo, reason: body.reason },
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });

    return this.get(actor, id);
  }

  async collect(
    actor: Actor,
    id: string,
    returnCode: string,
    meta: RequestMeta,
  ): Promise<DeliveryReturn> {
    const now = new Date();
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<'done' | 'wrong' | 'locked'> => {
        const ret = await this.lockMine(tx, actor, id);
        if (ret.status === 'in_transit') return 'done';
        if (ret.status !== 'pickup_assigned') {
          throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
        }
        if (ret.codeTries >= DELIVERY_CODE_MAX_TRIES) return 'locked';

        const expected = this.decryptCode(ret.returnCodeHash);
        const matches =
          expected !== null &&
          expected.length === returnCode.length &&
          timingSafeEqual(Buffer.from(expected), Buffer.from(returnCode));

        if (!matches) {
          const tries = ret.codeTries + 1;
          await tx.returnRequest.update({ where: { id }, data: { codeTries: tries } });
          if (tries < DELIVERY_CODE_MAX_TRIES) return 'wrong';
          await tx.auditEvent.create({
            data: {
              actorAccountId: actor.accountId,
              action: 'orders.return_code_locked',
              targetType: 'return_request',
              targetId: id,
              after: { tries },
              ip: meta.ip ?? null,
              correlationId: meta.correlationId ?? null,
            },
          });
          return 'locked';
        }

        await tx.returnRequest.update({
          where: { id },
          data: {
            status: 'in_transit',
            pickedUpAt: now,
            returnCodeHash: null,
          },
        });
        await tx.returnEvent.create({
          data: {
            returnId: id,
            type: 'return.picked_up',
            payload: {},
            actorType: 'staff',
            actorAccountId: actor.accountId,
          },
        });
        await tx.orderOutbox.create({
          data: {
            aggregateType: 'return_request',
            aggregateId: id,
            eventType: DomainEvent.RETURN_PICKED_UP,
            payload: {
              orderId: ret.orderId,
              subOrderId: ret.subOrderId,
              returnId: id,
              returnNumber: ret.returnNumber,
            },
          },
        });
        await tx.auditEvent.create({
          data: {
            actorAccountId: actor.accountId,
            action: 'orders.return_collected',
            targetType: 'return_request',
            targetId: id,
            ip: meta.ip ?? null,
            correlationId: meta.correlationId ?? null,
          },
        });
        return 'done';
      },
    );

    if (outcome === 'locked') {
      throw new AppError('CODE_LOCKED', 422, { detail: 'too many wrong codes' });
    }
    if (outcome === 'wrong') {
      throw new AppError('CODE_INVALID', 422, { detail: 'wrong code' });
    }
    return this.get(actor, id);
  }

  async handToSeller(actor: Actor, id: string, meta: RequestMeta): Promise<DeliveryReturn> {
    const now = new Date();
    const deadline = new Date(now.getTime() + 2 * 86_400_000);
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockMine(tx, actor, id);
      if (ret.status === 'received') return;
      if (ret.status !== 'in_transit') {
        throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
      }
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: 'received',
          receivedAt: now,
          sellerDeadlineAt: deadline,
        },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: 'return.received',
          payload: { sellerDeadlineAt: deadline.toISOString() },
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'return_request',
          aggregateId: id,
          eventType: DomainEvent.RETURN_RECEIVED,
          payload: {
            orderId: ret.orderId,
            subOrderId: ret.subOrderId,
            returnId: id,
            returnNumber: ret.returnNumber,
            sellerDeadlineAt: deadline.toISOString(),
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.return_handed_to_seller',
          targetType: 'return_request',
          targetId: id,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(actor, id);
  }

  private async lockMine(tx: Prisma.TransactionClient, actor: Actor, id: string) {
    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "orders"."return_request" WHERE "id" = ${id}::uuid FOR UPDATE`,
    );
    const ret = await tx.returnRequest.findUnique({
      where: { id },
      select: {
        id: true,
        returnNumber: true,
        orderId: true,
        subOrderId: true,
        status: true,
        assignedTo: true,
        attemptCount: true,
        codeTries: true,
        returnCodeHash: true,
      },
    });
    if (!ret || ret.assignedTo !== actor.accountId) {
      throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
    }
    return ret;
  }

  private decryptCode(encrypted: string | null): string | null {
    if (!encrypted) return null;
    try {
      return this.secretBox.decrypt(encrypted);
    } catch {
      return null;
    }
  }

  private toView(
    row: ReturnRow,
    sellerAddress: DeliveryReturn['sellerAddress'],
    viewerId: string,
  ): DeliveryReturn {
    const parsed = addressViewSchema
      .pick({
        fullName: true,
        line1: true,
        line2: true,
        city: true,
        state: true,
        postalCode: true,
        phone: true,
      })
      .safeParse(row.order.shippingAddress);
    const from = parsed.success ? parsed.data : null;
    // Pool: where only (like parcels). The buyer's name, street and phone go to the driver who
    // holds the pickup, and only until it is collected.
    const showPickup = row.assignedTo === viewerId && row.status === 'pickup_assigned';
    const lastAttempt = row.attempts[row.attempts.length - 1] ?? null;
    return {
      id: row.id,
      returnNumber: row.returnNumber,
      orderNumber: row.order.orderNumber,
      subOrderId: row.subOrderId,
      status: row.status,
      reasonKind: row.reasonKind,
      assignedTo: row.assignedTo,
      assignedAt: row.assignedAt?.toISOString() ?? null,
      attemptCount: row.attemptCount,
      codeTries: row.codeTries,
      nextAttemptAllowedAt: lastAttempt
        ? attemptAllowedAt(lastAttempt.createdAt).toISOString()
        : null,
      buyerCity: from?.city ?? '',
      buyerState: from?.state ?? '',
      pickupFrom:
        showPickup && from
          ? {
              name: from.fullName,
              line1: from.line1,
              line2: from.line2 ?? null,
              city: from.city,
              state: from.state,
              postalCode: from.postalCode,
              phone: from.phone ?? null,
            }
          : null,
      sellerName: row.subOrder.sellerNameSnapshot,
      sellerAddress,
      lines: row.lines.map((l) => ({
        id: l.id,
        orderLineId: l.orderLineId,
        title: lineTitle(l.orderLine.titleSnapshot),
        qty: l.qty,
        reason: l.reason,
      })),
      attempts: row.attempts.map((a) => ({
        id: a.id,
        attemptNo: a.attemptNo,
        reason: a.reason,
        note: a.note,
        createdAt: a.createdAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
