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
import { generateDeliveryCode } from './delivery-code.service.js';
import { afterCursor } from '../reviews/after-cursor.js';

const MINE_STATUSES = ['pickup_assigned', 'in_transit', 'sending_back'] as const;
/** In the pool: pickups (to the seller) and send-back trips (to the buyer, plan/47 RT5). */
const POOL_STATUSES = ['approved', 'sending_back'] as const;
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
      status: { in: [...POOL_STATUSES] },
      assignedTo: null,
      // plan/50 SH-T71: a carrier return travels with its label, never with a driver.
      way: 'own_staff',
    };
    const mineWhere: Prisma.ReturnRequestWhereInput = {
      status: { in: [...MINE_STATUSES] },
      assignedTo: actor.accountId,
    };
    const where = query.view === 'mine' ? mineWhere : poolWhere;

    const [rows, poolCount, mineCount] = await Promise.all([
      this.prisma.returnRequest.findMany({
        where: { ...where, ...afterCursor(query.cursor).where },
        take: query.limit + 1,
        ...afterCursor(query.cursor).page,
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
    const inPool =
      (POOL_STATUSES as readonly string[]).includes(row.status) &&
      row.assignedTo === null &&
      row.way === 'own_staff';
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
        select: {
          id: true,
          status: true,
          assignedTo: true,
          orderId: true,
          subOrderId: true,
          way: true,
        },
      });
      if (!ret) throw new AppError('RETURN_NOT_FOUND', 404, { detail: 'Return not found' });
      if (ret.way === 'carrier') {
        throw AppError.conflict('CONFLICT', 'This return travels with a carrier label');
      }
      if (
        ret.assignedTo === actor.accountId &&
        (ret.status === 'pickup_assigned' || ret.status === 'sending_back')
      ) {
        return;
      }
      if (!(POOL_STATUSES as readonly string[]).includes(ret.status) || ret.assignedTo !== null) {
        throw AppError.conflict('CONFLICT', 'Return pickup already taken or not available');
      }
      const sendBack = ret.status === 'sending_back';
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: sendBack ? 'sending_back' : 'pickup_assigned',
          assignedTo: actor.accountId,
          assignedAt: now,
        },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: sendBack ? 'return.send_back_assigned' : 'return.pickup_assigned',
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
      // Send-back: only before the items are on board.
      const sendBack = ret.status === 'sending_back' && ret.sendBackPickedUpAt === null;
      if (ret.status !== 'pickup_assigned' && !sendBack) {
        throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
      }
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: sendBack ? 'sending_back' : 'approved',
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
      if (ret.status === 'sending_back' && ret.sendBackPickedUpAt !== null) {
        await this.sendBackAttemptFailed(tx, actor, ret, body, meta, now);
        return;
      }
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
        const check = await this.checkCode(tx, actor, ret, returnCode, meta);
        if (check !== 'ok') return check;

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

    throwIfCodeRefused(outcome);
    return this.get(actor, id);
  }

  /**
   * plan/47 RT5 (RT-D12): the driver of a send-back trip has the rejected items from the seller.
   * The buyer's code is made now; the buyer sees it on the return page.
   */
  async collectFromSeller(actor: Actor, id: string, meta: RequestMeta): Promise<DeliveryReturn> {
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const ret = await this.lockMine(tx, actor, id);
      if (ret.status !== 'sending_back') {
        throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
      }
      // The answer to the first request was lost.
      if (ret.sendBackPickedUpAt !== null) return;
      await tx.returnRequest.update({
        where: { id },
        data: {
          sendBackPickedUpAt: now,
          returnCodeHash: this.secretBox.encrypt(generateDeliveryCode()),
          codeTries: 0,
        },
      });
      await tx.returnEvent.create({
        data: {
          returnId: id,
          type: 'return.send_back_picked_up',
          payload: {},
          actorType: 'staff',
          actorAccountId: actor.accountId,
        },
      });
      await tx.auditEvent.create({
        data: {
          actorAccountId: actor.accountId,
          action: 'orders.return_send_back_collected',
          targetType: 'return_request',
          targetId: id,
          ip: meta.ip ?? null,
          correlationId: meta.correlationId ?? null,
        },
      });
    });
    return this.get(actor, id);
  }

  /** plan/47 RT5 (RT-D12): the rejected items are back with the buyer (buyer's code) → closed. */
  async deliverToBuyer(
    actor: Actor,
    id: string,
    returnCode: string,
    meta: RequestMeta,
  ): Promise<DeliveryReturn> {
    const now = new Date();
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<'done' | 'wrong' | 'locked'> => {
        const ret = await this.lockMine(tx, actor, id);
        if (ret.status === 'closed') return 'done';
        if (ret.status !== 'sending_back' || ret.sendBackPickedUpAt === null) {
          throw new AppError('INVALID_STATE', 409, { detail: `Return is ${ret.status}` });
        }
        const check = await this.checkCode(tx, actor, ret, returnCode, meta);
        if (check !== 'ok') return check;

        await tx.returnRequest.update({
          where: { id },
          data: { status: 'closed', closedAt: now, returnCodeHash: null },
        });
        await tx.returnLine.updateMany({
          where: { returnId: id, isOpen: true, inspection: 'rejected' },
          data: { isOpen: false },
        });
        await tx.returnEvent.create({
          data: {
            returnId: id,
            type: 'return.sent_back',
            payload: {},
            actorType: 'staff',
            actorAccountId: actor.accountId,
          },
        });
        await tx.orderOutbox.create({
          data: {
            aggregateType: 'return_request',
            aggregateId: id,
            eventType: DomainEvent.RETURN_SENT_BACK,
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
            action: 'orders.return_sent_back',
            targetType: 'return_request',
            targetId: id,
            ip: meta.ip ?? null,
            correlationId: meta.correlationId ?? null,
          },
        });
        return 'done';
      },
    );
    throwIfCodeRefused(outcome);
    return this.get(actor, id);
  }

  /** A failed visit at the buyer's door on a send-back trip: recorded, the driver tries again. */
  private async sendBackAttemptFailed(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ret: { id: string },
    body: AttemptReturnFailedRequest,
    meta: RequestMeta,
    now: Date,
  ): Promise<void> {
    const last = await tx.returnAttempt.findFirst({
      where: { returnId: ret.id },
      orderBy: { attemptNo: 'desc' },
      select: { attemptNo: true, createdAt: true, toBuyer: true },
    });
    if (last?.toBuyer && attemptAllowedAt(last.createdAt) > now) {
      throw AppError.conflict('ATTEMPT_TOO_SOON', 'the last attempt was a short time ago');
    }
    const attemptNo = (last?.attemptNo ?? 0) + 1;
    await tx.returnAttempt.create({
      data: {
        returnId: ret.id,
        attemptNo,
        staffAccountId: actor.accountId,
        reason: body.reason,
        note: body.note || null,
        toBuyer: true,
      },
    });
    await tx.returnRequest.update({ where: { id: ret.id }, data: { codeTries: 0 } });
    await tx.returnEvent.create({
      data: {
        returnId: ret.id,
        type: 'return.send_back_attempt_failed',
        payload: { attemptNo, reason: body.reason },
        actorType: 'staff',
        actorAccountId: actor.accountId,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'orders.return_send_back_failed',
        targetType: 'return_request',
        targetId: ret.id,
        after: { attemptNo, reason: body.reason },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
  }

  /** The buyer's code, with the same tries and lock as parcels (OL-D7). */
  private async checkCode(
    tx: Prisma.TransactionClient,
    actor: Actor,
    ret: { id: string; codeTries: number; returnCodeHash: string | null },
    returnCode: string,
    meta: RequestMeta,
  ): Promise<'ok' | 'wrong' | 'locked'> {
    if (ret.codeTries >= DELIVERY_CODE_MAX_TRIES) return 'locked';
    const expected = this.decryptCode(ret.returnCodeHash);
    const matches =
      expected !== null &&
      expected.length === returnCode.length &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(returnCode));
    if (matches) return 'ok';
    const tries = ret.codeTries + 1;
    // Kept although the request fails, so this transaction must not be rolled back.
    await tx.returnRequest.update({ where: { id: ret.id }, data: { codeTries: tries } });
    if (tries < DELIVERY_CODE_MAX_TRIES) return 'wrong';
    await tx.auditEvent.create({
      data: {
        actorAccountId: actor.accountId,
        action: 'orders.return_code_locked',
        targetType: 'return_request',
        targetId: ret.id,
        after: { tries },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
    return 'locked';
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
        sendBackPickedUpAt: true,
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
    // plan/47 RT5: a send-back trip; the buyer's address once the items are on board.
    const toBuyer = row.status === 'sending_back';
    const showDeliverTo = toBuyer && row.assignedTo === viewerId && row.sendBackPickedUpAt !== null;
    const lastAttempt = row.attempts[row.attempts.length - 1] ?? null;
    const address =
      from === null
        ? null
        : {
            name: from.fullName,
            line1: from.line1,
            line2: from.line2 ?? null,
            city: from.city,
            state: from.state,
            postalCode: from.postalCode,
            phone: from.phone ?? null,
          };
    return {
      id: row.id,
      returnNumber: row.returnNumber,
      orderNumber: row.order.orderNumber,
      subOrderId: row.subOrderId,
      status: row.status,
      direction: toBuyer ? 'to_buyer' : 'to_seller',
      sendBackPickedUpAt: row.sendBackPickedUpAt?.toISOString() ?? null,
      deliverTo: showDeliverTo ? address : null,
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
      pickupFrom: showPickup ? address : null,
      sellerName: row.subOrder.sellerNameSnapshot,
      sellerAddress,
      // Send-back: only the rejected items go back.
      lines: row.lines
        .filter((l) => !toBuyer || l.inspection === 'rejected')
        .map((l) => ({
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
        toBuyer: a.toBuyer,
        createdAt: a.createdAt.toISOString(),
      })),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}

function throwIfCodeRefused(outcome: 'done' | 'wrong' | 'locked'): void {
  if (outcome === 'locked') {
    throw new AppError('CODE_LOCKED', 422, { detail: 'too many wrong codes' });
  }
  if (outcome === 'wrong') {
    throw new AppError('CODE_INVALID', 422, { detail: 'wrong code' });
  }
}
