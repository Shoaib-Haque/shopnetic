import type { Job, JobsOptions } from 'bullmq';
import { z } from 'zod';
import {
  type DomainEventJob,
  type MailSendJob,
  type NotificationDispatchJob,
  DomainEvent,
} from '@shopnetic/events';
import type { PrismaClient } from '@shopnetic/db';
import type { Notice } from '../orders/order-notices.js';
import type { LiveEventPublisher } from './live-event-publisher.js';
import { dealLabel } from '../orders/deal-label.js';
import {
  appendMessagingReturnLine,
  isMessagingReturnHookEvent,
  isReturnsHookDb,
} from '../messaging/returns-hook.js';

export const orderPlacedPayloadSchema = z.object({
  orderId: z.string(),
  orderNumber: z.string(),
  accountId: z.string(),
  email: z.string().email(),
  /** plan/55 FR-P8: the order waits for the payment check. */
  onHold: z.boolean().optional(),
  itemsSubtotalMinor: z.number(),
  discountTotalMinor: z.number().optional(),
  shippingDiscountTotalMinor: z.number().optional(),
  /** C6a: part of the discount total paid with points (plan/34 LP7); older events have none. */
  pointsDiscountMinor: z.number().optional(),
  shippingTotalMinor: z.number(),
  taxTotalMinor: z.number(),
  grandTotalMinor: z.number(),
  shippingAddress: z.object({
    fullName: z.string(),
    line1: z.string(),
    line2: z.string().nullable().optional(),
    city: z.string(),
    state: z.string(),
    postalCode: z.string(),
    country: z.string(),
  }),
  lines: z.array(
    z.object({
      offerId: z.string(),
      title: z.unknown(),
      qty: z.number(),
      unitPriceMinor: z.number(),
      sellerName: z.string(),
    }),
  ),
  // Older events have neither: they were all paid by card.
  paymentMethodType: z.enum(['card', 'cod']).optional(),
  /** plan/47 RT4: part of the total paid from the Shopnetic wallet; older events have none. */
  walletPaidMinor: z.number().optional(),
  parcels: z
    .array(
      z.object({
        sellerName: z.string(),
        totalMinor: z.number(),
        discountMinor: z.number().optional(),
        walletPaidMinor: z.number().optional(),
      }),
    )
    .optional(),
  spendTiers: z
    .array(
      z.object({
        name: z.string(),
        ownerType: z.enum(['platform', 'seller']),
        discountMinor: z.number(),
      }),
    )
    .optional(),
  /** C4 deals (plan/34 BG13); older events have none. */
  deals: z
    .array(
      z.object({
        name: z.string(),
        ownerType: z.enum(['platform', 'seller']),
        buyQty: z.number(),
        getQty: z.number(),
        rewardKind: z.enum(['free', 'percent', 'fixed']),
        percentBps: z.number().nullable(),
        amountMinor: z.number().nullable(),
        sets: z.number(),
        discountMinor: z.number(),
      }),
    )
    .optional(),
});

export const draftApprovedPayloadSchema = z.object({
  draftId: z.string().optional(),
  productId: z.string().optional(),
  ownerType: z.string().optional(),
  ownerId: z.string().optional(),
  proposedBy: z.string().optional(),
  approvedBy: z.string().optional(),
  version: z.number().optional(),
});

export const draftRejectedPayloadSchema = z.object({
  draftId: z.string().optional(),
  productId: z.string().optional(),
  ownerType: z.string().optional(),
  ownerId: z.string().optional(),
  proposedBy: z.string().optional(),
  rejectedBy: z.string().optional(),
  rejectionReason: z.string().nullable().optional(),
});

export const draftPartiallyApprovedPayloadSchema = z.object({
  draftId: z.string().optional(),
  productId: z.string().optional(),
  ownerType: z.string().optional(),
  ownerId: z.string().optional(),
  approvedFields: z.array(z.string()).optional(),
  rejectedFields: z.array(z.string()).optional(),
  remainingFields: z.array(z.string()).optional(),
  reviewedBy: z.string().optional(),
});

export const draftCancelledPayloadSchema = z.object({
  draftId: z.string().optional(),
  productId: z.string().optional(),
  reason: z.string().optional(),
});

export interface DomainEventLogger {
  info(msg: string): void;
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(msg: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(msg: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
  debug?(msg: string): void;
  debug?(obj: Record<string, unknown>, msg?: string): void;
}

export interface DomainEventDbClient {
  [key: string]: unknown;
}

export interface DomainEventProcessResult {
  handled: boolean;
  action: string;
  eventId: string;
  eventType: string;
}

export interface MailQueueClient {
  add(name: string, data: MailSendJob, opts?: JobsOptions): Promise<unknown>;
}

/** Emails of one event (plan/42 section 8). */
export interface EventNotices {
  handles(eventType: string): boolean;
  of(job: DomainEventJob): Promise<Notice[]>;
}

/** Durable in-app notifications of one event (plan/42 section 8, OL-8). */
export interface EventDispatchProducer {
  handles(eventType: string): boolean;
  build(job: DomainEventJob): Promise<NotificationDispatchJob[]>;
}

export interface NotificationDispatchQueueClient {
  add(
    name: string,
    data: NotificationDispatchJob,
    opts?: { jobId?: string; delay?: number; removeOnComplete?: boolean | number },
  ): Promise<unknown>;
}

/**
 * The job id is the outbox id, so an event that is processed again sends nothing twice: BullMQ
 * ignores an id it still knows. Kept a week, longer than any retry of an event.
 */
function sendOnce(key: string): JobsOptions {
  return {
    jobId: `order_${key}`,
    attempts: 5,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 7 * 24 * 3600 },
    removeOnFail: { age: 30 * 24 * 3600 },
  };
}

export type DomainEventHandler = (
  job: DomainEventJob,
  log: DomainEventLogger,
  prisma: PrismaClient | DomainEventDbClient,
  mailQueue?: MailQueueClient,
) => Promise<DomainEventProcessResult>;

function parsePayload<T>(
  schema: z.ZodType<T>,
  job: DomainEventJob,
  log: DomainEventLogger,
): T | Record<string, never> {
  const parsed = schema.safeParse(job.payload);
  if (!parsed.success) {
    log.warn(
      {
        eventId: job.id,
        eventType: job.eventType,
        issues: parsed.error.issues,
      },
      'Domain event payload validation failed; falling back to empty payload',
    );
    return {};
  }
  return parsed.data;
}

/**
 * Handlers for `catalog.draft_*` domain events.
 *
 * NOTE: INVARIANT — STRICT NO-MAIL POLICY.
 * Proposer notification emails are delivered synchronously by `reviewDraft()`
 * in `apps/api/src/catalog/services/shadow-draft.service.ts` (plan/31 §4 deliberate
 * transactional shortcut).
 * This consumer is strictly a domain event sink for logging/audit telemetry,
 * search-indexer invalidation triggers, and future webhook dispatches.
 * It MUST NOT enqueue or send email.
 */
async function handleDraftApproved(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = parsePayload(draftApprovedPayloadSchema, job, log);

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      proposedBy: payload.proposedBy,
      approvedBy: payload.approvedBy,
      version: payload.version,
    },
    'Draft approved domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_approved_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftRejected(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = parsePayload(draftRejectedPayloadSchema, job, log);

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      proposedBy: payload.proposedBy,
      rejectedBy: payload.rejectedBy,
      hasRejectionReason: Boolean(payload.rejectionReason),
    },
    'Draft rejected domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_rejected_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftPartiallyApproved(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = parsePayload(draftPartiallyApprovedPayloadSchema, job, log);

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      ownerType: payload.ownerType,
      ownerId: payload.ownerId,
      approvedCount: payload.approvedFields?.length ?? 0,
      rejectedCount: payload.rejectedFields?.length ?? 0,
      remainingCount: payload.remainingFields?.length ?? 0,
      reviewedBy: payload.reviewedBy,
    },
    'Draft partially approved domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_partially_approved_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

async function handleDraftCancelled(
  job: DomainEventJob,
  log: DomainEventLogger,
): Promise<DomainEventProcessResult> {
  const payload = parsePayload(draftCancelledPayloadSchema, job, log);

  log.info(
    {
      eventId: job.id,
      eventType: job.eventType,
      draftId: payload.draftId,
      productId: payload.productId,
      reason: payload.reason,
    },
    'Draft cancelled domain event consumed (telemetry & projection sink)',
  );

  return {
    handled: true,
    action: 'draft_cancelled_telemetry_recorded',
    eventId: job.id,
    eventType: job.eventType,
  };
}

function codText(
  parcels: { sellerName: string; totalMinor: number; walletPaidMinor?: number | undefined }[],
): string {
  // plan/47 RT4: the wallet part is already paid; cash covers the rest.
  const lines = parcels.map(
    (p) =>
      `- ${p.sellerName}: $${(Math.max(0, p.totalMinor - (p.walletPaidMinor ?? 0)) / 100).toFixed(2)}`,
  );
  return `
Payment: Cash on delivery. Each parcel is paid separately when it arrives. Please have the exact amount ready:
${lines.join('\n')}
`;
}

async function handleOrderPlaced(
  job: DomainEventJob,
  log: DomainEventLogger,
  _prisma: PrismaClient | DomainEventDbClient,
  mailQueue?: MailQueueClient,
): Promise<DomainEventProcessResult> {
  const payload = parsePayload(orderPlacedPayloadSchema, job, log);
  if (!('orderNumber' in payload) || !payload.orderNumber) {
    return {
      handled: false,
      action: 'order_placed_payload_invalid',
      eventId: job.id,
      eventType: job.eventType,
    };
  }

  const linesText = payload.lines
    .map((l) => {
      const title =
        typeof l.title === 'string'
          ? l.title
          : ((l.title as Record<string, string>)?.en ?? 'Product');
      return `- ${l.qty}x ${title} (${l.sellerName}) — $${(l.unitPriceMinor / 100).toFixed(2)} ea`;
    })
    .join('\n');

  const addr = payload.shippingAddress;
  const addressText = `${addr.fullName}\n${addr.line1}${addr.line2 ? `\n${addr.line2}` : ''}\n${addr.city}, ${addr.state} ${addr.postalCode}\n${addr.country}`;

  const tierDiscountList = (payload.spendTiers ?? []).filter((t) => t.discountMinor > 0);
  const tierTotal = tierDiscountList.reduce((s, t) => s + t.discountMinor, 0);
  const dealList = (payload.deals ?? []).filter((d) => d.discountMinor > 0);
  const dealTotal = dealList.reduce((s, d) => s + d.discountMinor, 0);
  const pointsMinor = payload.pointsDiscountMinor ?? 0;
  // "Discounts" stays code only: deals, tiers and points are listed on their own (BG13, LP7).
  const codeDiscountMinor = Math.max(
    0,
    (payload.discountTotalMinor ?? 0) - tierTotal - dealTotal - pointsMinor,
  );
  const pointsLine = pointsMinor > 0 ? `\nPoints: -$${(pointsMinor / 100).toFixed(2)}` : '';
  const dealSummaryLines = dealList
    .map((d) => `\n${d.name} (${dealLabel(d)}): -$${(d.discountMinor / 100).toFixed(2)}`)
    .join('');
  const tierSummaryLines = tierDiscountList
    .map((t) => `\n${t.name}: -$${(t.discountMinor / 100).toFixed(2)}`)
    .join('');
  const discountLine =
    codeDiscountMinor > 0 ? `\nDiscounts: -$${(codeDiscountMinor / 100).toFixed(2)}` : '';
  const shippingDiscountLine =
    (payload.shippingDiscountTotalMinor ?? 0) > 0
      ? `\nShipping discount: -$${((payload.shippingDiscountTotalMinor ?? 0) / 100).toFixed(2)}`
      : '';
  const parcelDiscountLines = (payload.parcels ?? [])
    .filter((p) => (p.discountMinor ?? 0) > 0)
    .map((p) => `- ${p.sellerName}: -$${((p.discountMinor ?? 0) / 100).toFixed(2)}`);
  const parcelDiscountsText =
    parcelDiscountLines.length > 0 ? `\nParcel Discounts:\n${parcelDiscountLines.join('\n')}` : '';

  // plan/47 RT4: what the wallet paid, then what the card or cash covers.
  const walletMinor = payload.walletPaidMinor ?? 0;
  const restMinor = Math.max(0, payload.grandTotalMinor - walletMinor);
  const walletLines =
    walletMinor > 0
      ? `\nPaid with Shopnetic wallet: -$${(walletMinor / 100).toFixed(2)}` +
        (restMinor > 0
          ? `\n${payload.paymentMethodType === 'cod' ? 'To pay in cash' : 'Paid by card'}: $${(restMinor / 100).toFixed(2)}`
          : '')
      : '';

  const text = `Thank you for your order!
${
  payload.onHold
    ? '\nWe are checking your order, usually within a day. We will email you when it is done.\n'
    : ''
}
Order Number: ${payload.orderNumber}

Items:
${linesText}

Shipping Address:
${addressText}

Order Summary:
Items Subtotal: $${(payload.itemsSubtotalMinor / 100).toFixed(2)}${dealSummaryLines}${tierSummaryLines}${discountLine}${pointsLine}
Shipping: $${(payload.shippingTotalMinor / 100).toFixed(2)}${shippingDiscountLine}
Estimated Tax: $${(payload.taxTotalMinor / 100).toFixed(2)}
Order Total: $${(payload.grandTotalMinor / 100).toFixed(2)}${walletLines}${parcelDiscountsText}
${payload.paymentMethodType === 'cod' && restMinor > 0 ? codText(payload.parcels ?? []) : ''}`;

  if (mailQueue) {
    await mailQueue.add(
      'send',
      {
        to: payload.email,
        subject: `Order Confirmation — ${payload.orderNumber}`,
        text,
        key: 'buyer.order_placed',
        order: { id: payload.orderId, number: payload.orderNumber },
      },
      sendOnce(`${job.id}_confirmation`),
    );
    log.info(
      { orderNumber: payload.orderNumber, to: payload.email },
      'order confirmation email enqueued to mail queue',
    );
  } else {
    log.warn(
      { orderNumber: payload.orderNumber },
      'mailQueue not provided to domainEventProcessor; skipped email enqueue',
    );
  }

  return {
    handled: true,
    action: 'order_placed_confirmation_email_enqueued',
    eventId: job.id,
    eventType: job.eventType,
  };
}

const EVENT_HANDLERS: Record<string, DomainEventHandler> = {
  'catalog.draft_approved': handleDraftApproved,
  'catalog.draft_rejected': handleDraftRejected,
  'catalog.draft_partially_approved': handleDraftPartiallyApproved,
  'catalog.draft_cancelled': handleDraftCancelled,
  [DomainEvent.ORDER_PLACED]: handleOrderPlaced,
};

/**
 * BullMQ processor factory for `QueueName.DOMAIN_EVENTS`.
 */
export function processDomainEventJob(
  prisma: PrismaClient | DomainEventDbClient,
  log: DomainEventLogger,
  mailQueue?: MailQueueClient,
  notices?: EventNotices,
  dispatchProducer?: EventDispatchProducer,
  liveEvents?: LiveEventPublisher,
  notificationDispatchQueue?: NotificationDispatchQueueClient,
  /** Runs before the live event, so a page that refreshes reads the new price. */
  refreshCampaignPrice?: (job: DomainEventJob) => Promise<void>,
  /** Tells the outbox row that its job needs no second send (RV-151). */
  clearReceipt?: (job: DomainEventJob) => Promise<void>,
): (job: Job<DomainEventJob>) => Promise<DomainEventProcessResult> {
  const run = async (data: DomainEventJob): Promise<DomainEventProcessResult> => {
    const handler = EVENT_HANDLERS[data.eventType];
    let handledByOrderHooks = false;

    if (mailQueue && notices?.handles(data.eventType)) {
      // Staff-only notices (order:manage) continue to go directly to mailQueue.
      const list = await notices.of(data);
      for (const { key, to, subject, text } of list) {
        await mailQueue.add('send', { to, subject, text, key: 'staff.order' }, sendOnce(key));
      }
      if (list.length > 0) {
        log.info(
          { eventId: data.id, eventType: data.eventType, count: list.length },
          'staff order emails enqueued',
        );
      }
      handledByOrderHooks = true;
    }

    if (notificationDispatchQueue && dispatchProducer?.handles(data.eventType)) {
      const dispatchJobs = await dispatchProducer.build(data);
      for (const dJob of dispatchJobs) {
        const accountId = dJob.accountIds[0] ?? 'unknown';
        await notificationDispatchQueue.add('dispatch', dJob, {
          jobId: `${data.id}_${accountId}_${dJob.eventKey}`,
          removeOnComplete: 500,
        });
      }
      log.info(
        { eventId: data.id, eventType: data.eventType, count: dispatchJobs.length },
        'notification dispatch jobs enqueued',
      );
      handledByOrderHooks = true;
    }

    await refreshCampaignPrice?.(data);

    await liveEvents?.publish({
      ...data,
      payload: (data.payload ?? {}) as Record<string, unknown>,
    });

    if (isMessagingReturnHookEvent(data.eventType) && isReturnsHookDb(prisma)) {
      await appendMessagingReturnLine(prisma, data);
    }

    if (handledByOrderHooks && !handler) {
      return {
        handled: true,
        action: 'order_notices_dispatched',
        eventId: data.id,
        eventType: data.eventType,
      };
    }

    if (handler) {
      return handler(data, log, prisma, mailQueue);
    }

    // Default sink for other domain events across all contexts
    log.info(
      {
        eventId: data.id,
        sourceSchema: data.sourceSchema,
        aggregateType: data.aggregateType,
        aggregateId: data.aggregateId,
        eventType: data.eventType,
      },
      'Domain event consumed (default telemetry sink)',
    );

    return {
      handled: true,
      action: 'default_telemetry_recorded',
      eventId: data.id,
      eventType: data.eventType,
    };
  };

  return async (job) => {
    const data = job.data;
    // These events queue an email that only Redis remembers. After a Redis loss a second run would
    // send it twice, so the row is cleared before the first email; retries of this job still run.
    // Bells, message lines and other notices know in the database what is done.
    const sendsPlainMail =
      mailQueue !== undefined &&
      (data.eventType in EVENT_HANDLERS || notices?.handles(data.eventType) === true);
    if (sendsPlainMail) await clearReceipt?.(data);
    const result = await run(data);
    if (!sendsPlainMail) await clearReceipt?.(data);
    return result;
  };
}
