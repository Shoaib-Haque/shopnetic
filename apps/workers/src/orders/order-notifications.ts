import { z } from 'zod';
import { Prisma, type PrismaClient } from '@shopnetic/db';
import {
  REALTIME_NOTIFICATION_CHANNEL,
  type NotificationPayload,
  type NotificationType,
  type RealtimeNotificationPush,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import { CAPTURE_MAX_TRIES } from '@shopnetic/payments';
import type { NoticeReader } from './order-notices.js';

export interface PendingNotification {
  accountId: string;
  audience: 'buyer' | 'seller';
  type: NotificationType;
  payload: NotificationPayload;
}

export interface RedisPublisherLike {
  publish(channel: string, message: string): Promise<number>;
}

export interface NotificationLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
}

const subOrderPayload = z.object({
  orderId: z.string().uuid(),
  subOrderId: z.string().uuid(),
});
const orderPlacedPayload = z.object({
  orderId: z.string().uuid(),
  /** plan/55 FR-T13: sellers hear of it on `order.hold_released`. */
  onHold: z.boolean().optional(),
  /** FR-T30: the hold began later, the sellers had their notice. */
  sellersKnow: z.boolean().optional(),
});
const attemptPayload = subOrderPayload.extend({
  attemptNo: z.number().int().positive(),
  reason: z.string(),
});
const captureFailedPayload = subOrderPayload.extend({
  tryNo: z.number().int().positive(),
});
const refundPayload = subOrderPayload.extend({
  amountMinor: z.number().int().nonnegative(),
});
const reminderPayload = subOrderPayload.extend({
  kind: z.enum(['tomorrow', 'today']),
});
const holdExpiringPayload = subOrderPayload.extend({
  target: z.enum(['seller', 'admin']),
});
const returnRequestedPayload = subOrderPayload.extend({
  returnId: z.string().uuid(),
  returnNumber: z.string().min(1),
});

const IN_APP_ORDER_EVENTS = new Set<string>([
  DomainEvent.ORDER_PLACED,
  DomainEvent.ORDER_HOLD_RELEASED,
  DomainEvent.SUBORDER_CONFIRMED,
  DomainEvent.SUBORDER_PICKED_UP,
  DomainEvent.SUBORDER_ATTEMPT_FAILED,
  DomainEvent.SUBORDER_RETURNING,
  DomainEvent.SUBORDER_CARRIER_NO_SCAN,
  DomainEvent.SUBORDER_CARRIER_PROBLEM,
  DomainEvent.SUBORDER_DELIVERED,
  DomainEvent.SUBORDER_CANCELLED,
  DomainEvent.PAYMENT_CAPTURE_FAILED,
  DomainEvent.PAYMENT_REFUNDED,
  DomainEvent.PAYMENT_REFUND_FAILED,
  DomainEvent.SUBORDER_SHIP_BY_REMINDER,
  DomainEvent.PAYMENT_HOLD_EXPIRING,
  DomainEvent.RETURN_REQUESTED,
]);

export function isOrderNotificationEvent(eventType: string): boolean {
  return IN_APP_ORDER_EVENTS.has(eventType);
}

/**
 * Builds buyer & seller in-app notifications for one domain event (plan/42 section 8, OL-8).
 */
export async function buildOrderNotifications(
  job: DomainEventJob,
  reader: NoticeReader,
): Promise<PendingNotification[]> {
  if (
    job.eventType === DomainEvent.ORDER_PLACED ||
    job.eventType === DomainEvent.ORDER_HOLD_RELEASED
  ) {
    const { orderId, onHold, sellersKnow } = orderPlacedPayload.parse(job.payload);
    if (onHold || sellersKnow) return [];
    const parcels = await reader.parcelsOfOrder(orderId);
    const out: PendingNotification[] = [];
    for (const p of parcels) {
      if (!p.sellerAccountId) continue;
      out.push({
        accountId: p.sellerAccountId,
        audience: 'seller',
        type: 'seller.order_new',
        payload: {
          orderId,
          subOrderId: p.subOrderId,
          orderNumber: p.orderNumber,
          amountMinor: p.totalMinor,
          currency: p.currency,
        },
      });
    }
    return out;
  }

  const { orderId, subOrderId } = subOrderPayload.parse(job.payload);
  const p = await reader.parcel(subOrderId);
  if (!p) return [];

  const base: NotificationPayload = {
    orderId,
    subOrderId: p.subOrderId,
    orderNumber: p.orderNumber,
    sellerName: p.sellerName,
  };

  switch (job.eventType) {
    case DomainEvent.SUBORDER_CONFIRMED:
      if (p.autoAccepted || !p.buyerAccountId) return [];
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.order_confirmed',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_PICKED_UP:
      if (!p.buyerAccountId) return [];
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.parcel_picked_up',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_ATTEMPT_FAILED: {
      if (!p.buyerAccountId) return [];
      const { attemptNo, reason } = attemptPayload.parse(job.payload);
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.attempt_failed',
          payload: { ...base, attemptNo, reason },
        },
      ];
    }

    case DomainEvent.SUBORDER_RETURNING:
      if (!p.sellerAccountId) return [];
      return [
        {
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.parcel_returning',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_CARRIER_NO_SCAN:
      if (!p.sellerAccountId) return [];
      return [
        {
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.carrier_no_scan',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_CARRIER_PROBLEM:
      if (!p.sellerAccountId) return [];
      return [
        {
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.carrier_problem',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_DELIVERED:
      if (!p.buyerAccountId) return [];
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.parcel_delivered',
          payload: base,
        },
      ];

    case DomainEvent.RETURN_REQUESTED: {
      const { returnId, returnNumber } = returnRequestedPayload.parse(job.payload);
      const out: PendingNotification[] = [];
      if (p.buyerAccountId) {
        out.push({
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.return_approved',
          payload: { ...base, returnId, returnNumber },
        });
      }
      if (p.sellerAccountId) {
        out.push({
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.return_coming',
          payload: { ...base, returnId, returnNumber },
        });
      }
      return out;
    }

    case DomainEvent.SUBORDER_CANCELLED: {
      const out: PendingNotification[] = [];
      const payload: NotificationPayload = {
        ...base,
        ...(p.cancelReason ? { reason: p.cancelReason } : {}),
      };
      if (p.buyerAccountId && p.cancelledBy !== 'buyer') {
        out.push({
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.order_cancelled',
          payload,
        });
      }
      if (p.sellerAccountId && p.cancelledBy !== 'seller' && !p.isHeld) {
        out.push({
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.order_cancelled',
          payload,
        });
      }
      return out;
    }

    case DomainEvent.PAYMENT_CAPTURE_FAILED: {
      const { tryNo } = captureFailedPayload.parse(job.payload);
      const isLastTry = tryNo >= CAPTURE_MAX_TRIES;
      if (tryNo > 1 && !isLastTry) return [];
      const out: PendingNotification[] = [];
      const payload: NotificationPayload = { ...base, tryNo, isLastTry };
      if (p.buyerAccountId) {
        out.push({
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.payment_declined',
          payload,
        });
      }
      if (p.sellerAccountId) {
        out.push({
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.payment_declined',
          payload,
        });
      }
      return out;
    }

    case DomainEvent.PAYMENT_REFUNDED: {
      if (!p.buyerAccountId) return [];
      const { amountMinor } = refundPayload.parse(job.payload);
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.payment_refunded',
          payload: { ...base, amountMinor, currency: p.currency },
        },
      ];
    }

    case DomainEvent.PAYMENT_REFUND_FAILED:
      if (!p.buyerAccountId) return [];
      return [
        {
          accountId: p.buyerAccountId,
          audience: 'buyer',
          type: 'buyer.payment_refund_failed',
          payload: base,
        },
      ];

    case DomainEvent.SUBORDER_SHIP_BY_REMINDER: {
      if (!p.sellerAccountId) return [];
      const { kind } = reminderPayload.parse(job.payload);
      return [
        {
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.ship_by_reminder',
          payload: { ...base, kind },
        },
      ];
    }

    case DomainEvent.PAYMENT_HOLD_EXPIRING: {
      const { target } = holdExpiringPayload.parse(job.payload);
      if (target !== 'seller' || !p.sellerAccountId) return [];
      return [
        {
          accountId: p.sellerAccountId,
          audience: 'seller',
          type: 'seller.hold_expiring',
          payload: base,
        },
      ];
    }

    default:
      return [];
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export async function dispatchOrderNotifications(
  prisma: PrismaClient,
  redisPub: RedisPublisherLike,
  reader: NoticeReader,
  job: DomainEventJob,
  logger: NotificationLogger,
): Promise<number> {
  const items = await buildOrderNotifications(job, reader);
  let createdCount = 0;

  for (const item of items) {
    let created;
    try {
      created = await prisma.notification.create({
        data: {
          accountId: item.accountId,
          eventId: job.id,
          type: item.type,
          payload: item.payload,
        },
      });
    } catch (err: unknown) {
      if (isUniqueViolation(err)) continue;
      throw err;
    }

    createdCount++;
    try {
      const unreadCount = await prisma.notification.count({
        where: { accountId: item.accountId, readAt: null },
      });
      const push: RealtimeNotificationPush = {
        accountId: item.accountId,
        audience: item.audience,
        notification: {
          id: created.id,
          type: item.type,
          payload: item.payload,
          readAt: null,
          createdAt: created.createdAt.toISOString(),
        },
        unreadCount,
      };
      await redisPub.publish(REALTIME_NOTIFICATION_CHANNEL, JSON.stringify(push));
    } catch (err: unknown) {
      logger.warn(
        {
          eventId: job.id,
          accountId: item.accountId,
          err: err instanceof Error ? err.message : String(err),
        },
        'realtime notification publish failed',
      );
    }
  }

  return createdCount;
}
