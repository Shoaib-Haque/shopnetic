/**
 * Domain event names + payload types shared across bounded contexts
 * (plan/02-architecture.md section 4). Producers write these to their outbox; consumers
 * subscribe. Names are `context.thing_happened`, past tense.
 *
 * STUB — populated as contexts are built. Payload schemas will move to Zod in
 * @shopnetic/contracts and be validated on publish + consume.
 */
export const DomainEvent = {
  // identity
  ACCOUNT_REGISTERED: 'identity.account_registered',
  ACCOUNT_ANONYMIZED: 'identity.account_anonymized',
  /** plan/43 BM1: suspend, reinstate, ban, unban. Payload `BuyerStatusChangedPayload`. */
  BUYER_STATUS_CHANGED: 'identity.buyer_status_changed',
  /** plan/43 BM3b: self-serve deletion requested or cancelled (emails). */
  BUYER_DELETION_CHANGED: 'identity.buyer_deletion_changed',
  // catalog
  CATEGORY_CREATED: 'catalog.category_created',
  CATEGORY_UPDATED: 'catalog.category_updated',
  CATEGORY_MOVED: 'catalog.category_moved',
  CATEGORY_DELETED: 'catalog.category_deleted',
  BRAND_CREATED: 'catalog.brand_created',
  BRAND_UPDATED: 'catalog.brand_updated',
  BRAND_MERGED: 'catalog.brand_merged',
  BRAND_DELETED: 'catalog.brand_deleted',
  OPTION_TYPE_CREATED: 'catalog.option_type_created',
  OPTION_TYPE_UPDATED: 'catalog.option_type_updated',
  OPTION_TYPE_DELETED: 'catalog.option_type_deleted',
  VALUE_SET_CREATED: 'catalog.value_set_created',
  VALUE_SET_UPDATED: 'catalog.value_set_updated',
  VALUE_SET_DELETED: 'catalog.value_set_deleted',
  CATEGORY_OPTION_SET: 'catalog.category_option_set',
  CATEGORY_OPTION_REMOVED: 'catalog.category_option_removed',
  PRODUCT_CREATED: 'catalog.product_created',
  PRODUCT_UPDATED: 'catalog.product_updated',
  PRODUCT_DELETED: 'catalog.product_deleted',
  PRODUCT_OPTIONS_CHANGED: 'catalog.product_options_changed',
  PRODUCT_APPROVED: 'catalog.product_approved',
  PRODUCT_REJECTED: 'catalog.product_rejected',
  PRODUCT_RESUBMITTED: 'catalog.product_resubmitted',
  PRODUCT_ARCHIVED: 'catalog.product_archived',
  VARIANT_CREATED: 'catalog.variant_created',
  VARIANT_UPDATED: 'catalog.variant_updated',
  VARIANT_DELETED: 'catalog.variant_deleted',
  MEDIA_CREATED: 'catalog.media_created',
  MEDIA_UPDATED: 'catalog.media_updated',
  MEDIA_DELETED: 'catalog.media_deleted',
  DRAFT_APPROVED: 'catalog.draft_approved',
  DRAFT_REJECTED: 'catalog.draft_rejected',
  DRAFT_PARTIALLY_APPROVED: 'catalog.draft_partially_approved',
  DRAFT_CANCELLED: 'catalog.draft_cancelled',
  // inventory
  OFFER_PRICE_CHANGED: 'inventory.offer_price_changed',
  OFFER_STOCK_CHANGED: 'inventory.offer_stock_changed',
  // seller
  SELLER_CREATED: 'seller.created',
  SELLER_STATUS_CHANGED: 'seller.status_changed',
  /** Admin held / released payouts, set a reserve or recorded a payment outside Stripe (plan/45 P3). */
  SELLER_PAYOUT_CHANGED: 'seller.payout_changed',
  /** Account health ladder step or appeal answer for the seller (plan/53 SD1, SD-P12). */
  SELLER_HEALTH_NOTICE: 'seller.health_notice',
  // cart
  CART_ITEM_ADDED: 'cart.item_added',
  CART_MERGED: 'cart.merged',
  CART_CLEARED: 'cart.cleared',
  // orders
  ORDER_PLACED: 'order.placed',
  /** plan/55: the order waits for the payment check, is still waiting after a day, may go on. */
  ORDER_HELD: 'order.held',
  ORDER_HOLD_REMINDER: 'order.hold_reminder',
  /** The bank reported a payment of this order as fraud (FR-T17); staff only. */
  ORDER_FRAUD_WARNING: 'order.fraud_warning',
  ORDER_HOLD_RELEASED: 'order.hold_released',
  SUBORDER_CONFIRMED: 'suborder.confirmed',
  SUBORDER_PACKED: 'suborder.packed',
  SUBORDER_PICKED_UP: 'suborder.picked_up',
  SUBORDER_ATTEMPT_FAILED: 'suborder.attempt_failed',
  SUBORDER_DELIVERED: 'suborder.delivered',
  SUBORDER_RETURNING: 'suborder.returning',
  SUBORDER_RETURNED: 'suborder.returned',
  SUBORDER_CANCELLED: 'suborder.cancelled',
  /** One box of a part, after another one left (plan/50 SH3); the part itself goes on. */
  SUBORDER_BOX_CANCELLED: 'suborder.box_cancelled',
  SUBORDER_BOX_SPLIT: 'suborder.box_split',
  SUBORDER_SHIP_BY_REMINDER: 'suborder.ship_by_reminder',
  SUBORDER_CARRIER_NO_SCAN: 'suborder.carrier_no_scan',
  SUBORDER_CARRIER_PROBLEM: 'suborder.carrier_problem',
  /** A carrier scan was worked (plan/50 SH5b): live re-read of the order page only. */
  SUBORDER_TRACKING_UPDATED: 'suborder.tracking_updated',
  // returns (plan/47 RT1, RT2)
  RETURN_REQUESTED: 'return.requested',
  RETURN_CANCELLED: 'return.cancelled',
  RETURN_PICKUP_ASSIGNED: 'return.pickup_assigned',
  RETURN_PICKUP_FAILED: 'return.pickup_failed',
  RETURN_PICKED_UP: 'return.picked_up',
  RETURN_RECEIVED: 'return.received',
  RETURN_INSPECTED: 'return.inspected',
  RETURN_INSPECT_REMINDER: 'return.inspect_reminder',
  // returns (plan/47 RT5)
  RETURN_REPLACEMENT_SENT: 'return.replacement_sent',
  RETURN_SENDING_BACK: 'return.sending_back',
  RETURN_SENT_BACK: 'return.sent_back',
  /** plan/50 SH-T75: a carrier return or send-back label was bought (payload has `kind`). */
  RETURN_LABEL_READY: 'return.label_ready',
  /** plan/50 SH-T79: scans of a return or send-back label were worked (ids only, live re-read). */
  RETURN_TRACKING_UPDATED: 'return.tracking_updated',
  /** plan/50 SH-T80: day 10 of an unused return label (payload has `lastDay`). */
  RETURN_LABEL_REMINDER: 'return.label_reminder',
  /** plan/50 SH-T77: admin moved a carrier return or send-back to own delivery staff. */
  RETURN_WAY_CHANGED: 'return.way_changed',
  /** plan/50 SH-T80: a send-back label without a scan for 7 days (seller reminder). */
  RETURN_SEND_BACK_NO_SCAN: 'return.send_back_no_scan',
  RETURN_ESCALATED: 'return.escalated',
  RETURN_ESCALATION_DECIDED: 'return.escalation_decided',
  // payments (written to the orders outbox)
  PAYMENT_CAPTURED: 'payment.captured',
  PAYMENT_CASH_COLLECTED: 'payment.cash_collected',
  PAYMENT_CAPTURE_FAILED: 'payment.capture_failed',
  PAYMENT_VOIDED: 'payment.voided',
  PAYMENT_VOID_FAILED: 'payment.void_failed',
  PAYMENT_REFUNDED: 'payment.refunded',
  PAYMENT_REFUND_FAILED: 'payment.refund_failed',
  PAYMENT_HOLD_EXPIRING: 'payment.hold_expiring',
  PAYMENT_CHARGEBACK_OPENED: 'payment.chargeback_opened',
  PAYMENT_RECONCILIATION_ALERT: 'payment.reconciliation_alert',
  /** Seller payouts (plan/45 PO-T24): run skips/failures, platform balance low, owed > 30 days. */
  PAYMENT_PAYOUT_ALERT: 'payment.payout_alert',
  // buyer wallet cash-outs (plan/47 RT4, RT-P4; written to the orders outbox)
  WALLET_CASHOUT_REQUESTED: 'wallet.cashout_requested',
  WALLET_CASHOUT_PAID: 'wallet.cashout_paid',
  WALLET_CASHOUT_CANCELLED: 'wallet.cashout_cancelled',
  // review, Q&A, reports & disputes (plan/35)
  REVIEW_PUBLISHED: 'review.published',
  REVIEW_MODERATED: 'review.moderated',
  REVIEW_REPLIED: 'review.replied',
  QUESTION_CREATED: 'review.question_created',
  ANSWER_CREATED: 'review.answer_created',
  REPORT_SUBMITTED: 'review.report_submitted',
  REPORT_RESOLVED: 'review.report_resolved',
  DISPUTE_OPENED: 'review.dispute_opened',
  DISPUTE_RESPONDED: 'review.dispute_responded',
  DISPUTE_RESOLVED: 'review.dispute_resolved',
  DISPUTE_WITHDRAWN: 'review.dispute_withdrawn',
  // messaging (plan/48 MS-T11; ids only, never message text)
  MESSAGING_MESSAGE_SENT: 'messaging.message_sent',
  MESSAGING_THREAD_READ: 'messaging.thread_read',
  // campaigns (plan/49 CM-T12)
  CAMPAIGN_SELLER_NOTICE: 'campaign.seller_notice',
  /** plan/51 DG-T21: the virus check refused a seller's file (seller outbox). */
  DIGITAL_FILE_REFUSED: 'digital.file_refused',
  /** plan/51 DG-T11: a digital part was charged and released (orders outbox, aggregate sub_order). */
  DIGITAL_RELEASED: 'digital.released',
  /** plan/51 DG-T20: a bought file's year ends in 30 days (orders outbox, aggregate sub_order). */
  DIGITAL_ACCESS_ENDING: 'digital.access_ending',
  /** plan/51 DG-T20: an offer has 5 keys or fewer left (seller outbox, aggregate offer). */
  DIGITAL_LOW_KEYS: 'digital.low_keys',
  /** An offer's campaign price went on or off: buy box, search and open pages follow. */
  CAMPAIGN_OFFER_PRICE_CHANGED: 'campaign.offer_price_changed',
  /** CM-T37: campaign started >= 60s ago; dispatch buyer.campaign_started notice. */
  CAMPAIGN_REMINDER_DUE: 'campaign.reminder_due',
} as const;

export type DomainEvent = (typeof DomainEvent)[keyof typeof DomainEvent];

export interface EventEnvelope<TPayload = unknown> {
  id: string;
  name: DomainEvent;
  occurredAt: string;
  correlationId: string;
  payload: TPayload;
}

/**
 * BullMQ queue names + job payloads — "async commands," distinct from the
 * domain events above (`02-architecture.md` section 4: an event is
 * "something happened, N consumers may care"; a command is "do this
 * reliably, once"). The queue name doubles as the BullMQ queue name:
 * `apps/api` enqueues, `apps/workers` consumes
 * (`plan/31-background-jobs-and-queues.md`).
 */
export const QueueName = {
  DOMAIN_EVENTS: 'domain-events',
  MAIL: 'mail',
  MEDIA_CLEANUP: 'media-cleanup',
  MEDIA_VALIDATION: 'media-validation',
  IMAGE_VARIANTS: 'image-variants',
  /** Background removal of product photos, one at a time (plan/54 SR9). */
  IMAGE_BACKGROUND: 'image-background',
  VIDEO_MODERATION: 'video-moderation',
  VIDEO_TRANSCODE: 'video-transcode',
  BULK_IMPORT: 'bulk-import',
  SEARCH_INDEX: 'search-index',
  NOTIFICATION_DISPATCH: 'notification-dispatch',
  STRIPE_EVENTS: 'stripe-events',
  /** Weekly seller payouts and admin "Retry failed" (plan/45 PO-T12, PO-T16). */
  PAYOUT_RUN: 'payout-run',
  /** Carrier tracking events from webhook or daily check (plan/50 SH-T60, SH-T62). */
  CARRIER_TRACKING: 'carrier-tracking',
} as const;

/**
 * Tries of the `mail` and `notification-dispatch` jobs (RV-52): after 30 s, 1, 2, 4 … 256 minutes,
 * 8.5 hours in total, so a mail server that is away for a night loses nothing. What has no
 * value that late has its own end (`MailSendJob.expiresAt`, `isTooLate` in the workers).
 */
export const SEND_RETRY = {
  attempts: 11,
  backoff: { type: 'exponential', delay: 30_000 },
} as const;

export type QueueName = (typeof QueueName)[keyof typeof QueueName];

export type OutboxSourceSchema =
  | 'catalog'
  | 'inventory'
  | 'seller'
  | 'identity'
  | 'cart'
  | 'orders'
  | 'review';

export interface DomainEventJob<TPayload = Record<string, unknown>> {
  id: string;
  sourceSchema: OutboxSourceSchema;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: TPayload;
  headers?: Record<string, unknown> | null | undefined;
  createdAt: string;
}

export interface MediaSweepJob {
  gracePeriodMs?: number | undefined;
}

export interface MediaValidationJob {
  mediaAssetId: string;
  fileKey: string;
  expectedKind: 'image' | 'video';
}

export interface VideoModerationJob {
  mediaAssetId: string;
  fileKey: string;
  jobId?: string | undefined;
  startedAt?: number | undefined;
  attemptCount?: number | undefined;
}

export interface VideoTranscodeJob {
  mediaAssetId: string;
  fileKey: string;
  ownerType: string;
  ownerId: string;
}

export interface ImageVariantJob {
  mediaAssetId: string;
  fileKey: string;
  isPoster?: boolean;
}

export interface ImageBackgroundJob {
  mediaAssetId: string;
  /** A person asked for it, so it is done for any picture, not only the product's main photo. */
  requested?: boolean;
}

/** Memory can be short for a while, so the tries are minutes apart: 1, 2, 4 and 8. */
export const IMAGE_BACKGROUND_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: { count: 500 },
  removeOnFail: { count: 1000 },
} as const;

/** Rendered text, ready to send — the worker knows nothing about templates or
 * locales; it adds the HTML part from the same text and sends (`plan/31-background-jobs-and-queues.md`
 * section 3: `apps/api` renders, `apps/workers` sends). */
export interface MailSendJob {
  to: string;
  /** ISO time after which the email is dropped, not sent: the link in it no longer works. */
  expiresAt?: string;
  subject: string;
  text: string;
  /** Event key, e.g. `account.verify_email`: colour and heading of the HTML part (plan/54 SR-P14). */
  key?: string;
  /** Order email: pictures and prices of its items, and the link to it. */
  order?: { id: string; number: string };
}

export interface BulkImportJob {
  importJobId: string;
  type: 'offers' | 'products';
  plane: 'marketplace' | 'staff';
  actorId: string;
  sellerId?: string | undefined;
  fileKey: string;
}

export type SearchIndexAction =
  | 'upsert'
  | 'delete'
  | 'reindex_all'
  | 'reindex_seller'
  | 'reindex_category'
  | 'reindex_brand';

export interface SearchIndexJob {
  action: SearchIndexAction;
  variantId?: string | undefined;
  productId?: string | undefined;
  /** Set for stock events that only know the offer; the indexer resolves it to the offer's variant. */
  offerId?: string | undefined;
  sellerId?: string | undefined;
  /** `reindex_category`: this category and everything below it. */
  categoryId?: string | undefined;
  /** `reindex_brand`: every product of this brand. */
  brandId?: string | undefined;
  sourceEvent?: string | undefined;
  timestamp?: string | undefined;
}

export interface NotificationDispatchJob {
  eventId: string;
  eventKey: string;
  accountIds: string[];
  payload: Record<string, unknown>;
  correlationId?: string | undefined;
  /**
   * plan/43 BM3b: send the email here instead of the account's address. Only for the "account
   * deleted" email, whose account no longer has a real address when the job runs.
   */
  emailTo?: string | undefined;
  /**
   * plan/49 CM-T38: optional ISO expiry for push delivery; push is dropped once past this time
   * and Web Push TTL is capped by the seconds remaining. Does not affect bell or other notices.
   */
  pushExpiresAt?: string | undefined;
  /**
   * plan/53 SD-T45: the shop whose member gets this notice. Checked again when the job runs, so a
   * removed member gets nothing.
   */
  memberOfSellerId?: string | undefined;
}

/**
 * `payout-run` job. The Monday scheduler sends no data (this week's run); admin "Retry failed"
 * sends the week and `retryOnly` (plan/45 P3).
 */
export interface PayoutRunJob {
  /** Monday of the run, `YYYY-MM-DD`. */
  week?: string;
  retryOnly?: boolean;
}

export interface StripeEventJob {
  providerEventId: string;
  eventRef: string;
}

export interface CarrierTrackingJob {
  trackingEventId: string;
  eventRef: string;
  labelId: string | null;
}

/** plan/48 MS-T11: ids only, never message text. */
export interface MessagingMessageSentPayload {
  threadId: string;
  messageId: string;
  senderKind: 'buyer' | 'seller' | 'system';
  buyerAccountId: string;
  sellerId: string;
}

/** plan/48 MS-T11: ids only. */
export interface MessagingThreadReadPayload {
  threadId: string;
  readerKind: 'buyer' | 'seller';
  lastReadMessageId: string;
  buyerAccountId: string;
  sellerId: string;
}
