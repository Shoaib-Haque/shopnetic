import {
  REALTIME_GATEWAY_CHANNEL,
  formatMoney,
  realtimeGatewayEventSchema,
  walletCashoutEventPayloadSchema,
  type RealtimeGatewayEvent,
} from '@shopnetic/contracts';
import { DomainEvent, type DomainEventJob } from '@shopnetic/events';
import type { PrismaClient } from '@shopnetic/db';

/** The shop's owner and its members who answer messages; events written before SD5 name the owner only. */
function shopChatAccounts(payload: Record<string, unknown>): string[] {
  const all = payload['sellerAccountIds'];
  const ids = Array.isArray(all) ? all : [payload['sellerAccountId']];
  return ids.filter((id): id is string => typeof id === 'string' && id !== '');
}

export interface LiveEventRedisPublisher {
  publish(channel: string, message: string): Promise<number>;
  set?(
    key: string,
    value: string,
    expiryMode: 'EX',
    time: number,
    setMode: 'NX',
  ): Promise<'OK' | null>;
}

export interface LiveEventLogger {
  warn(obj: Record<string, unknown>, msg: string): void;
}

export type LiveEventDb = Pick<PrismaClient, 'offer' | 'variant' | 'subOrder' | 'returnRequest'>;

const SUBORDER_STATUS_EVENTS: Record<string, string> = {
  [DomainEvent.SUBORDER_CONFIRMED]: 'confirmed',
  [DomainEvent.SUBORDER_PACKED]: 'packed',
  [DomainEvent.SUBORDER_PICKED_UP]: 'picked_up',
  [DomainEvent.SUBORDER_ATTEMPT_FAILED]: 'attempt_failed',
  [DomainEvent.SUBORDER_DELIVERED]: 'delivered',
  [DomainEvent.SUBORDER_RETURNING]: 'returning',
  [DomainEvent.SUBORDER_RETURNED]: 'returned',
  [DomainEvent.SUBORDER_CANCELLED]: 'cancelled',
  [DomainEvent.SUBORDER_BOX_CANCELLED]: 'box_cancelled',
  [DomainEvent.SUBORDER_BOX_SPLIT]: 'box_split',
  [DomainEvent.SUBORDER_TRACKING_UPDATED]: 'tracking',
};

/** plan/50 SH6b: the buyer's open return page reads itself again after these. */
const RETURN_PAGE_EVENTS: ReadonlySet<string> = new Set([
  DomainEvent.RETURN_CANCELLED,
  DomainEvent.RETURN_PICKUP_ASSIGNED,
  DomainEvent.RETURN_PICKUP_FAILED,
  DomainEvent.RETURN_PICKED_UP,
  DomainEvent.RETURN_RECEIVED,
  DomainEvent.RETURN_INSPECTED,
  DomainEvent.RETURN_REPLACEMENT_SENT,
  DomainEvent.RETURN_SENDING_BACK,
  DomainEvent.RETURN_SENT_BACK,
  DomainEvent.RETURN_LABEL_READY,
  DomainEvent.RETURN_TRACKING_UPDATED,
  DomainEvent.RETURN_WAY_CHANGED,
  DomainEvent.RETURN_ESCALATION_DECIDED,
]);

const DISPUTE_STATUS_FALLBACK: Record<string, string> = {
  [DomainEvent.DISPUTE_OPENED]: 'seller_response_pending',
  [DomainEvent.DISPUTE_RESPONDED]: 'under_review',
  [DomainEvent.DISPUTE_RESOLVED]: 'resolved',
  [DomainEvent.DISPUTE_WITHDRAWN]: 'withdrawn',
  // plan/47 RT5 (RT-T18): an escalated return is a new case for staff (admin bell).
  [DomainEvent.RETURN_ESCALATED]: 'under_review',
};

export interface LiveEventPublisher {
  publish(job: DomainEventJob<Record<string, unknown>>): Promise<void>;
}

export interface LiveEventPublisherOptions {
  coalesceMs?: number;
}

/**
 * Projects committed outbox events onto `REALTIME_GATEWAY_CHANNEL` (`plan/15` section 1).
 * Publish failures are logged and never fail or retry the outbox job.
 */
export function createLiveEventPublisher(
  prisma: LiveEventDb,
  redis: LiveEventRedisPublisher,
  log: LiveEventLogger,
  options?: LiveEventPublisherOptions,
): LiveEventPublisher {
  const coalesceMs = options?.coalesceMs ?? 2000;
  const pendingTrailing = new Map<string, ReturnType<typeof setTimeout>>();

  async function emitValidated(event: RealtimeGatewayEvent): Promise<void> {
    const parsed = realtimeGatewayEventSchema.safeParse(event);
    if (!parsed.success) return;
    await redis.publish(REALTIME_GATEWAY_CHANNEL, JSON.stringify(parsed.data));
  }

  async function coalesceAndEmitCatalog(
    productId: string,
    eventName: 'stock.updated' | 'price.updated' | 'buybox.updated',
  ): Promise<void> {
    const key = `realtime:coalesce:${productId}:${eventName}`;
    if (redis.set) {
      const acquired = await redis.set(
        key,
        '1',
        'EX',
        Math.max(1, Math.ceil(coalesceMs / 1000)),
        'NX',
      );
      if (acquired === null) {
        if (!pendingTrailing.has(key)) {
          const timer = setTimeout(() => {
            pendingTrailing.delete(key);
            void emitValidated({
              namespace: '/catalog',
              room: `product:${productId}`,
              event: eventName,
              data: { productId },
            }).catch((err: unknown) => {
              log.warn(
                {
                  err: err instanceof Error ? err.message : String(err),
                  productId,
                  eventName,
                },
                'realtime trailing live event publish failed (ignored)',
              );
            });
          }, coalesceMs);
          if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
            timer.unref();
          }
          pendingTrailing.set(key, timer);
        }
        return;
      }
    }
    await emitValidated({
      namespace: '/catalog',
      room: `product:${productId}`,
      event: eventName,
      data: { productId },
    });
  }

  async function resolveProductId(
    payload: Record<string, unknown>,
    aggregateId: string,
  ): Promise<string | null> {
    if (typeof payload['productId'] === 'string' && payload['productId'].length > 0) {
      return payload['productId'];
    }
    let variantId =
      typeof payload['variantId'] === 'string' && payload['variantId'].length > 0
        ? payload['variantId']
        : null;
    if (!variantId) {
      const offerId =
        typeof payload['offerId'] === 'string' && payload['offerId'].length > 0
          ? payload['offerId']
          : aggregateId;
      if (!offerId) return null;
      const offer = await prisma.offer.findUnique({
        where: { id: offerId },
        select: { variantId: true },
      });
      variantId = offer?.variantId ?? null;
    }
    if (!variantId) return null;
    const variant = await prisma.variant.findUnique({
      where: { id: variantId },
      select: { productId: true },
    });
    return variant?.productId ?? null;
  }

  return {
    async publish(job: DomainEventJob<Record<string, unknown>>): Promise<void> {
      try {
        const payload = job.payload ?? {};

        // 1. Inventory stock / offer updates -> /catalog product:{productId}
        if (
          job.eventType === 'stock.updated' ||
          job.eventType === DomainEvent.OFFER_STOCK_CHANGED
        ) {
          const productId = await resolveProductId(payload, job.aggregateId);
          if (productId) {
            await coalesceAndEmitCatalog(productId, 'stock.updated');
          }
          return;
        }

        if (
          job.eventType === 'offer.updated' ||
          job.eventType === DomainEvent.OFFER_PRICE_CHANGED ||
          job.eventType === DomainEvent.CAMPAIGN_OFFER_PRICE_CHANGED
        ) {
          const productId = await resolveProductId(payload, job.aggregateId);
          if (!productId) return;
          await coalesceAndEmitCatalog(productId, 'price.updated');
          const priceOrStatusChanged =
            job.eventType === DomainEvent.OFFER_PRICE_CHANGED ||
            job.eventType === DomainEvent.CAMPAIGN_OFFER_PRICE_CHANGED ||
            payload['priceChanged'] === true ||
            payload['statusChanged'] === true ||
            payload['buyboxChanged'] === true;
          if (priceOrStatusChanged) {
            await coalesceAndEmitCatalog(productId, 'buybox.updated');
          }
          return;
        }

        // 2. Review disputes -> /admin queue:disputes
        if (job.eventType in DISPUTE_STATUS_FALLBACK) {
          const disputeId =
            typeof payload['disputeId'] === 'string' ? payload['disputeId'] : job.aggregateId;
          const caseNumber = typeof payload['caseNumber'] === 'string' ? payload['caseNumber'] : '';
          const status =
            typeof payload['status'] === 'string'
              ? payload['status']
              : (DISPUTE_STATUS_FALLBACK[job.eventType] ?? 'updated');

          await emitValidated({
            namespace: '/admin',
            room: 'queue:disputes',
            event: 'dispute.updated',
            data: { disputeId, caseNumber, status },
          });
          return;
        }

        // 3. Review fraud reports -> /admin queue:reports
        if (job.eventType === DomainEvent.REPORT_SUBMITTED) {
          const reportId =
            typeof payload['reportId'] === 'string' ? payload['reportId'] : job.aggregateId;
          const targetType = typeof payload['targetType'] === 'string' ? payload['targetType'] : '';

          await emitValidated({
            namespace: '/admin',
            room: 'queue:reports',
            event: 'report.new',
            data: { reportId, targetType },
          });
          return;
        }

        // 3b. Buyer wallet cash-out requests -> /admin queue:wallet (plan/47 RT4, wallet:manage)
        if (job.eventType === DomainEvent.WALLET_CASHOUT_REQUESTED) {
          const parsed = walletCashoutEventPayloadSchema.safeParse(payload);
          if (!parsed.success) return;
          const amount = formatMoney(parsed.data.amountMinor, parsed.data.currency, 'en');
          await emitValidated({
            namespace: '/admin',
            room: 'queue:wallet',
            event: 'system.alert',
            data: {
              kind: DomainEvent.WALLET_CASHOUT_REQUESTED,
              title: `Wallet cash-out of ${amount} requested`,
              link: `/payments/wallet-cashouts?target=${parsed.data.cashoutId}`,
            },
          });
          return;
        }

        // 3c. An order waits for staff, or still waits after a day -> /admin queue:fraud (plan/55 FR2)
        if (
          job.eventType === DomainEvent.ORDER_HELD ||
          job.eventType === DomainEvent.ORDER_HOLD_REMINDER ||
          job.eventType === DomainEvent.ORDER_FRAUD_WARNING
        ) {
          const orderId =
            typeof payload['orderId'] === 'string' ? payload['orderId'] : job.aggregateId;
          await emitValidated({
            namespace: '/admin',
            room: 'queue:fraud',
            event: 'system.alert',
            data: {
              kind: job.eventType,
              title: typeof payload['orderNumber'] === 'string' ? payload['orderNumber'] : '',
              link: `/order-checks?target=${orderId}`,
            },
          });
          return;
        }

        // 4. Order sub-order status events -> /buyer user:{buyerAccountId}
        if (job.eventType in SUBORDER_STATUS_EVENTS) {
          const subOrderId =
            typeof payload['subOrderId'] === 'string' ? payload['subOrderId'] : job.aggregateId;
          const status =
            typeof payload['status'] === 'string'
              ? payload['status']
              : (SUBORDER_STATUS_EVENTS[job.eventType] ?? '');
          let buyerAccountId =
            typeof payload['buyerAccountId'] === 'string' ? payload['buyerAccountId'] : null;
          let orderNumber =
            typeof payload['orderNumber'] === 'string' ? payload['orderNumber'] : null;

          if (!buyerAccountId || !orderNumber) {
            const sub = await prisma.subOrder.findUnique({
              where: { id: subOrderId },
              select: { order: { select: { accountId: true, orderNumber: true } } },
            });
            buyerAccountId = buyerAccountId ?? sub?.order?.accountId ?? null;
            orderNumber = orderNumber ?? sub?.order?.orderNumber ?? null;
          }

          if (buyerAccountId && orderNumber) {
            await emitValidated({
              namespace: '/buyer',
              room: `user:${buyerAccountId}`,
              event: 'order.updated',
              data: { orderNumber, subOrderId, status },
            });
          }
          return;
        }

        // 4b. Return events -> /buyer user:{buyerAccountId} (ids only, plan/50 SH6b)
        if (RETURN_PAGE_EVENTS.has(job.eventType)) {
          const returnId =
            typeof payload['returnId'] === 'string' ? payload['returnId'] : job.aggregateId;
          const ret = await prisma.returnRequest.findUnique({
            where: { id: returnId },
            select: { buyerAccountId: true, returnNumber: true },
          });
          if (ret) {
            await emitValidated({
              namespace: '/buyer',
              room: `user:${ret.buyerAccountId}`,
              event: 'return.updated',
              data: { returnNumber: ret.returnNumber },
            });
          }
          return;
        }

        // 5. Messaging events -> /buyer user:{buyerAccountId} or /seller seller:{accountId} of the owner and chat members (ids only)
        if (job.eventType === DomainEvent.MESSAGING_MESSAGE_SENT) {
          const threadId =
            typeof payload['threadId'] === 'string' ? payload['threadId'] : job.aggregateId;
          const messageId = typeof payload['messageId'] === 'string' ? payload['messageId'] : '';
          const recipientSide = payload['recipientSide'];
          const buyerAccountId =
            typeof payload['buyerAccountId'] === 'string' ? payload['buyerAccountId'] : '';
          const sellerAccountIds = shopChatAccounts(payload);
          if (recipientSide === 'buyer' && buyerAccountId && threadId && messageId) {
            await emitValidated({
              namespace: '/buyer',
              room: `user:${buyerAccountId}`,
              event: 'message.new',
              data: { threadId, messageId },
            });
          } else if (recipientSide === 'seller' && threadId && messageId) {
            for (const accountId of sellerAccountIds) {
              await emitValidated({
                namespace: '/seller',
                room: `seller:${accountId}`,
                event: 'message.new',
                data: { threadId, messageId },
              });
            }
          }
          return;
        }

        if (job.eventType === DomainEvent.MESSAGING_THREAD_READ) {
          const threadId =
            typeof payload['threadId'] === 'string' ? payload['threadId'] : job.aggregateId;
          const lastReadMessageId =
            typeof payload['lastReadMessageId'] === 'string' ? payload['lastReadMessageId'] : '';
          const readerSide = payload['readerSide'];
          const buyerAccountId =
            typeof payload['buyerAccountId'] === 'string' ? payload['buyerAccountId'] : '';
          const sellerAccountIds = shopChatAccounts(payload);
          if (readerSide === 'seller' && buyerAccountId && threadId && lastReadMessageId) {
            await emitValidated({
              namespace: '/buyer',
              room: `user:${buyerAccountId}`,
              event: 'message.read',
              data: { threadId, lastReadMessageId },
            });
          } else if (readerSide === 'buyer' && threadId && lastReadMessageId) {
            for (const accountId of sellerAccountIds) {
              await emitValidated({
                namespace: '/seller',
                room: `seller:${accountId}`,
                event: 'message.read',
                data: { threadId, lastReadMessageId },
              });
            }
          }
        }
      } catch (err: unknown) {
        log.warn(
          {
            eventId: job.id,
            eventType: job.eventType,
            err: err instanceof Error ? err.message : String(err),
          },
          'live-event publish failed (non-fatal)',
        );
      }
    },
  };
}
