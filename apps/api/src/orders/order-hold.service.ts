import { Injectable } from '@nestjs/common';
import { Prisma } from '@shopnetic/db';
import { DomainEvent } from '@shopnetic/events';
import { isLateHold, syncOrderStatus, type PartCancelCall } from '@shopnetic/payments';
import { AppError } from '../common/app-error.js';
import type { RequestMeta } from '../identity/identity.service.js';
import { StockService } from '../inventory/stock.service.js';
import { PaymentOperationsService } from '../payment/payment-operations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { shipBy } from './order-state.js';
import { assertTransition, cancelLocked, lockOrderParts } from './sub-order-change.js';

interface Decision {
  orderId: string;
  /** The staff member who decides. */
  accountId: string;
  note: string | null;
}

/**
 * plan/55 FR-T9 to FR-T11: staff let a waiting order go on or cancel it. The caller checks
 * `fraud:review`. Both lock the parts first and the check last, like every cancel path, so a buyer
 * who cancels at the same moment waits instead of blocking.
 */
@Injectable()
export class OrderHoldService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentOperationsService,
    private readonly stock: StockService,
  ) {}

  async approve({ orderId, accountId, note }: Decision, meta: RequestMeta): Promise<void> {
    const digital = await this.prisma.$transaction(async (tx) => {
      const parts = await lockOrderParts(tx, orderId);
      const now = new Date();
      await this.decide(tx, { orderId, accountId, note }, 'approved', now);
      await tx.order.update({ where: { id: orderId }, data: { holdReleasedAt: now } });

      const open = parts.filter((p) => p.status === 'pending');
      const shops = await tx.shop.findMany({
        where: { sellerId: { in: open.map((p) => p.sellerId) }, autoAcceptOrders: true },
        select: { sellerId: true },
      });
      const autoAccept = new Set(shops.map((s) => s.sellerId));
      const started = await tx.orderEvent.findFirst({
        where: { orderId, type: 'payment_check_started' },
        orderBy: { createdAt: 'desc' },
        select: { payload: true },
      });
      const isLate = isLateHold(started);
      // After a late hold a part may already be confirmed or packed (FR-T30).
      const toShip = parts.filter(
        (p) => p.kind === 'physical' && ['pending', 'confirmed', 'packed'].includes(p.status),
      );
      for (const part of toShip) {
        // The seller could not go on before now, so the days count from now.
        const due = shipBy(now, part.handlingDays);
        const accepted = part.status === 'pending' && autoAccept.has(part.sellerId);
        await tx.subOrder.update({
          where: { id: part.id },
          data: { shipBy: due, ...(accepted ? { status: 'confirmed', confirmedAt: now } : {}) },
        });
        await tx.parcel.updateMany({
          where: { subOrderId: part.id, status: 'waiting' },
          data: { packBy: due },
        });
        if (accepted) {
          await tx.orderEvent.create({
            data: {
              orderId,
              subOrderId: part.id,
              type: 'confirmed',
              actorType: 'system',
              payload: { autoAccepted: true, confirmedAt: now.toISOString() },
            },
          });
        }
      }
      await syncOrderStatus(tx, orderId);
      await tx.orderOutbox.create({
        data: {
          aggregateType: 'order',
          aggregateId: orderId,
          eventType: DomainEvent.ORDER_HOLD_RELEASED,
          payload: { orderId, ...(isLate ? { sellersKnow: true } : {}) },
        },
      });
      await this.record(tx, { orderId, accountId, note }, 'approved', meta);
      return open.filter((p) => p.kind === 'digital').map((p) => p.id);
    });
    // FR-T9: what this call leaves open the digital charge job finishes.
    for (const id of digital) {
      await this.payments.finishDigitalCharge(id, { type: 'staff', accountId });
    }
  }

  /** Everything goes back: card holds, stock, keys, codes, campaign uses, points and wallet. */
  async cancel({ orderId, accountId, note }: Decision, meta: RequestMeta): Promise<void> {
    const by = { type: 'staff', accountId } as const;
    const calls = await this.prisma.$transaction(async (tx) => {
      const parts = await lockOrderParts(tx, orderId);
      await this.decide(tx, { orderId, accountId, note }, 'cancelled', new Date());
      const out: PartCancelCall[] = [];
      for (const part of parts.filter((p) => p.status !== 'cancelled')) {
        assertTransition(part.status, 'cancelled', 'staff');
        const call = await cancelLocked(
          tx,
          { payments: this.payments, stock: this.stock },
          part,
          by,
          { reason: 'fraud_check', note: null },
          meta,
        );
        if (call) out.push(call);
      }
      await this.record(tx, { orderId, accountId, note }, 'cancelled', meta);
      return out;
    });
    for (const call of calls) void this.payments.finishCancel(call, by);
  }

  /** FR-T11: only the first decision counts, whoever comes second. */
  private async decide(
    tx: Prisma.TransactionClient,
    { orderId, accountId, note }: Decision,
    state: 'approved' | 'cancelled',
    now: Date,
  ): Promise<void> {
    const { count } = await tx.fraudOrderCheck.updateMany({
      where: { orderId, state: 'held' },
      data: { state, decidedAt: now, decidedBy: accountId, note },
    });
    if (count === 1) return;
    const check = await tx.fraudOrderCheck.findUnique({
      where: { orderId },
      select: { state: true, decidedBy: true },
    });
    if (!check) throw new AppError('ORDER_NOT_FOUND', 404, { detail: 'order not found' });
    const who =
      check.decidedBy === null
        ? null
        : await tx.account.findUnique({
            where: { id: check.decidedBy },
            select: { email: true, plane: true },
          });
    throw new AppError('ORDER_CHECK_DECIDED', 409, {
      detail: 'the order does not wait for a decision',
      // The buyer may have cancelled it: then no name, only the state.
      extra: { state: check.state, decidedBy: who?.plane === 'staff' ? who.email : null },
    });
  }

  private async record(
    tx: Prisma.TransactionClient,
    { orderId, accountId, note }: Decision,
    state: 'approved' | 'cancelled',
    meta: RequestMeta,
  ): Promise<void> {
    await tx.orderEvent.create({
      data: {
        orderId,
        type: `payment_check_${state}`,
        payload: note === null ? {} : { note },
        actorType: 'staff',
        actorAccountId: accountId,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorAccountId: accountId,
        action: `fraud.order_${state}`,
        targetType: 'order',
        targetId: orderId,
        before: { state: 'held' },
        after: { state, ...(note === null ? {} : { note }) },
        ip: meta.ip ?? null,
        correlationId: meta.correlationId ?? null,
      },
    });
  }
}
