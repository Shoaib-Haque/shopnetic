import { z } from 'zod';
import { campaignNoticeChangeSchema } from './campaigns.js';

export const NOTIFICATION_TYPES = [
  'seller.order_new',
  'seller.order_cancelled',
  'seller.parcel_returning',
  'seller.carrier_no_scan',
  'seller.carrier_problem',
  'seller.payment_declined',
  'seller.ship_by_reminder',
  'seller.hold_expiring',
  'seller.escrow_released',
  'seller.dispute_opened',
  // Seller payouts (plan/45 PO-T24).
  'seller.payout_sent',
  'seller.bank_payout_failed',
  // Admin changes to a seller's payouts (plan/45 P3).
  'seller.payout_held',
  'seller.payout_hold_released',
  'seller.payout_reserve_changed',
  'seller.payout_outside_recorded',
  // Account health ladder and appeals (plan/53 SD1, SD-P12).
  'seller.health_at_risk',
  'seller.health_warning',
  'seller.health_offers_hidden',
  'seller.health_offers_restored',
  'seller.appeal_decided',
  'buyer.order_confirmed',
  'buyer.parcel_picked_up',
  'buyer.parcel_delivered',
  'buyer.attempt_failed',
  'buyer.parcel_stopped',
  'buyer.order_cancelled',
  'buyer.payment_refunded',
  'buyer.payment_refund_failed',
  'buyer.payment_declined',
  // Returns (plan/47 RT-T18).
  'buyer.return_approved',
  'buyer.return_picked_up',
  'buyer.return_pickup_failed',
  'buyer.return_inspected',
  'buyer.return_refunded',
  'seller.return_coming',
  'seller.return_arrived',
  'seller.return_inspect_reminder',
  // Replacements, send-back and escalation (plan/47 RT5).
  'buyer.replacement_sent',
  'buyer.return_sending_back',
  'buyer.return_escalation_decided',
  'seller.return_escalated',
  'seller.return_escalation_decided',
  // Carrier returns (plan/50 SH6).
  'buyer.return_label_ready',
  'buyer.return_label_reminder',
  'buyer.return_not_sent',
  'seller.return_send_back_no_scan',
  // Buyer wallet cash-outs (plan/47 RT4, RT-P4).
  'buyer.wallet_cashout_paid',
  'buyer.wallet_cashout_cancelled',
  // Messaging (plan/48 MS-D7, MS-D8, MS-T13; in-app only).
  'buyer.message_new',
  'buyer.campaign_started',
  'seller.message_new',
  'seller.message_unanswered',
  // Product questions and answers (in-app only).
  'seller.question_new',
  'buyer.question_answered',
  // Staff decided on a proposed product (in-app only).
  'seller.proposal_approved',
  'seller.proposal_refused',
  // Platform campaigns (plan/49 CM-T12; in-app only).
  'seller.campaign_update',
  // Digital goods (plan/51 DG-T21).
  'seller.digital_file_refused',
  'buyer.digital_ready',
  'seller.digital_sold',
  // plan/51 DG4 (DG-T20): the year of a file ends in 30 days; an offer has 5 keys or fewer left.
  'buyer.digital_access_ending',
  'seller.digital_low_keys',
] as const;

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

/** Order events carry the order fields; payout events (plan/45) carry `payoutId` / amount instead. */
export const notificationPayloadSchema = z.object({
  orderId: z.string().uuid().optional(),
  subOrderId: z.string().uuid().optional(),
  orderNumber: z.string().min(1).optional(),
  payoutId: z.string().uuid().optional(),
  /** Buyer wallet cash-out (plan/47 RT4). */
  cashoutId: z.string().uuid().optional(),
  /** Messaging bell reference (plan/48 MS-T13; ids only, never message text). */
  threadId: z.string().uuid().optional(),
  messageId: z.string().uuid().optional(),
  /** Product question bells: never the question or answer text. */
  questionId: z.string().uuid().optional(),
  productTitle: z.string().optional(),
  productSlug: z.string().optional(),
  /** Reserve set by admin (plan/45 P3); percent 0 means turned off. */
  reservePercent: z.number().int().optional(),
  reserveDays: z.number().int().optional(),
  sellerName: z.string().optional(),
  reason: z.string().optional(),
  kind: z.enum(['tomorrow', 'today']).optional(),
  amountMinor: z.number().int().optional(),
  currency: z.string().length(3).optional(),
  tryNo: z.number().int().positive().optional(),
  isLastTry: z.boolean().optional(),
  attemptNo: z.number().int().positive().optional(),
  returnId: z.string().uuid().optional(),
  returnNumber: z.string().optional(),
  /** Platform campaign (plan/49 CM-T12): which one, what changed, and for how many offers. */
  campaignId: z.string().uuid().optional(),
  campaignName: z.string().optional(),
  /** The buyer's notice opens `/campaigns/<slug>` (CM-T38). */
  campaignSlug: z.string().optional(),
  campaignChange: campaignNoticeChangeSchema.optional(),
  count: z.number().int().positive().optional(),
  /** Digital goods (plan/51 DG-T21): the offer and the refused file's name. */
  offerId: z.string().uuid().optional(),
  fileName: z.string().optional(),
  /** DG4: free keys left on the offer (low keys notice). */
  keysLeft: z.number().int().nonnegative().optional(),
  /** plan/53 SD1: day offers get hidden (warning), YYYY-MM-DD. */
  hideOn: z.string().optional(),
  /** plan/53 SD1: appeal answer. */
  appealOutcome: z.enum(['accepted', 'rejected']).optional(),
});
export type NotificationPayload = z.infer<typeof notificationPayloadSchema>;

export const notificationItemSchema = z.object({
  id: z.string().uuid(),
  type: notificationTypeSchema,
  payload: notificationPayloadSchema,
  readAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
});
export type NotificationItem = z.infer<typeof notificationItemSchema>;

/**
 * Which bell: the marketplace (`buyer`) or the seller portal (`seller`). A shop member is also a
 * buyer with the same account, so each bell shows and counts only its own notices (plan/53 SD-T45).
 */
export const notificationAudienceSchema = z.enum(['buyer', 'seller']);
export type NotificationAudience = z.infer<typeof notificationAudienceSchema>;

/** Every type starts with its audience: `buyer.` or `seller.`. */
export function notificationTypePrefix(audience: NotificationAudience): string {
  return `${audience}.`;
}

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid().optional(),
  unreadOnly: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .transform((v) => v === true || v === 'true')
    .optional(),
  audience: notificationAudienceSchema.optional(),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

export const notificationListResponseSchema = z.object({
  data: z.array(notificationItemSchema),
  meta: z.object({
    nextCursor: z.string().uuid().nullable(),
    unreadCount: z.number().int().nonnegative(),
  }),
});
export type NotificationListResponse = z.infer<typeof notificationListResponseSchema>;

export const notificationUnreadCountSchema = z.object({
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationUnreadCount = z.infer<typeof notificationUnreadCountSchema>;

export const notificationReadRequestSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(100).optional(),
    all: z.boolean().optional(),
    audience: notificationAudienceSchema.optional(),
  })
  .refine((v) => v.all === true || (v.ids !== undefined && v.ids.length > 0), {
    message: 'Either all=true or non-empty ids is required',
  });
export type NotificationReadRequest = z.infer<typeof notificationReadRequestSchema>;

export const notificationReadResponseSchema = z.object({
  updated: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
});
export type NotificationReadResponse = z.infer<typeof notificationReadResponseSchema>;

export const REALTIME_NOTIFICATION_CHANNEL = 'shopnetic:notifications';
export const REALTIME_GATEWAY_CHANNEL = 'shopnetic:realtime-events';

/**
 * Socket sign-in (plan/15 section 3). The browser never gets the access token: the BFF trades the
 * session for a ticket that opens one namespace and lives 60 s. A socket must present a fresh ticket
 * within `REALTIME_RENEW_SECONDS` or it is closed, so logout or a deactivated account cut it off.
 */
export const REALTIME_TICKET_AUDIENCE = 'realtime';
export const REALTIME_TICKET_TTL_SECONDS = 60;
export const REALTIME_RENEW_SECONDS = 300;
export const realtimeNamespaceSchema = z.enum(['buyer', 'seller', 'admin']);
export type RealtimeNamespace = z.infer<typeof realtimeNamespaceSchema>;
/** Admin queue rooms and the permission that opens each. */
/**
 * `wallet`: buyer wallet cash-out requests (plan/47 RT4, `wallet:manage`).
 * `campaigns`: campaign applications waiting (plan/49 CM-T12, `campaign:manage`).
 */
export const REALTIME_ADMIN_QUEUES = [
  'disputes',
  'reports',
  'payouts',
  'wallet',
  'campaigns',
  /** plan/55: orders that wait for the payment check. */
  'fraud',
] as const;
export const realtimeAdminQueueSchema = z.enum(REALTIME_ADMIN_QUEUES);
export type RealtimeAdminQueue = z.infer<typeof realtimeAdminQueueSchema>;

export const realtimeTicketRequestSchema = z
  .object({ namespace: z.enum(['buyer', 'seller']) })
  .strict();
export type RealtimeTicketRequest = z.infer<typeof realtimeTicketRequestSchema>;

export const realtimeTicketSchema = z.object({
  ticket: z.string().min(1),
  /** Seconds until the ticket can no longer open a socket. */
  expiresIn: z.number().int().positive(),
  /** Seconds within which the socket must send `auth:renew` with a new ticket. */
  renewWithin: z.number().int().positive(),
});
export type RealtimeTicket = z.infer<typeof realtimeTicketSchema>;

/** What the BFF returns to the browser. */
export const realtimeTicketResponseSchema = realtimeTicketSchema.extend({
  realtimeUrl: z.string().url(),
});
export type RealtimeTicketResponse = z.infer<typeof realtimeTicketResponseSchema>;

/** Claims inside the ticket, checked by apps/realtime. */
export const realtimeTicketClaimsSchema = z.object({
  sub: z.string().uuid(),
  ns: realtimeNamespaceSchema,
  queues: z.array(realtimeAdminQueueSchema).default([]),
});
export type RealtimeTicketClaims = z.infer<typeof realtimeTicketClaimsSchema>;

export const realtimeNotificationPushSchema = z.object({
  accountId: z.string().uuid(),
  audience: z.enum(['buyer', 'seller', 'admin']),
  notification: notificationItemSchema,
  unreadCount: z.number().int().nonnegative(),
});
export type RealtimeNotificationPush = z.infer<typeof realtimeNotificationPushSchema>;

export const realtimeGatewayEventSchema = z.discriminatedUnion('namespace', [
  z.object({
    namespace: z.literal('/buyer'),
    room: z.string().min(1),
    event: z.enum([
      'order.updated',
      'return.updated',
      'refund.updated',
      'price.dropped',
      'notification.new',
      'message.new',
      'message.read',
    ]),
    data: z.record(z.unknown()),
  }),
  z.object({
    namespace: z.literal('/seller'),
    room: z.string().min(1),
    event: z.enum([
      'suborder.new',
      'suborder.cancelled',
      'payout.sent',
      'inventory.low_stock',
      'dispute.updated',
      'message.new',
      'message.read',
    ]),
    data: z.record(z.unknown()),
  }),
  z.object({
    namespace: z.literal('/admin'),
    room: z.string().min(1),
    event: z.enum(['report.new', 'dispute.updated', 'queue.depth', 'system.alert']),
    data: z.record(z.unknown()),
  }),
  z.object({
    namespace: z.literal('/catalog'),
    room: z.string().min(1),
    event: z.enum(['stock.updated', 'price.updated', 'buybox.updated']),
    data: z.record(z.unknown()),
  }),
]);
export type RealtimeGatewayEvent = z.infer<typeof realtimeGatewayEventSchema>;

export const notificationChannelSchema = z.enum(['in_app', 'email', 'push', 'sms']);
export type NotificationChannelType = z.infer<typeof notificationChannelSchema>;

export const notificationCategorySchema = z.enum(['transactional', 'marketing']);
export type NotificationCategory = z.infer<typeof notificationCategorySchema>;

export interface NotificationEventDefinition {
  eventKey: string;
  audience: NotificationAudience;
  category: NotificationCategory;
  /** Channels offered in preferences UI & evaluated by dispatch. */
  channels: readonly NotificationChannelType[];
  /** Channels enabled by default when no preference row exists. */
  defaultChannels: readonly NotificationChannelType[];
  /** Channels that are always enabled and locked in UI/API (transactional email). */
  lockedChannels: readonly NotificationChannelType[];
  digestEligible: boolean;
  /** Translation key inside each app's notificationPreferences.events (or admin). */
  labelKey: string;
  /** True when no backend emitter sends this event yet (hidden from UI). */
  notSentYet?: boolean;
}

const NO_PUSH_ORDER_CHANNELS: readonly NotificationChannelType[] = ['in_app', 'email', 'sms'];
const PUSH_ORDER_CHANNELS: readonly NotificationChannelType[] = ['in_app', 'email', 'push', 'sms'];

export const NOTIFICATION_EVENT_CATALOG: readonly NotificationEventDefinition[] = [
  {
    eventKey: 'buyer.order_confirmed',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerOrderConfirmed',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    audience: 'buyer',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerParcelPickedUp',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    audience: 'buyer',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerParcelDelivered',
  },
  {
    eventKey: 'buyer.attempt_failed',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerAttemptFailed',
  },
  {
    eventKey: 'buyer.parcel_stopped',
    audience: 'buyer',
    category: 'transactional',
    channels: ['email'],
    defaultChannels: ['email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerParcelStopped',
  },
  {
    eventKey: 'buyer.order_cancelled',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerOrderCancelled',
  },
  {
    eventKey: 'buyer.payment_refunded',
    audience: 'buyer',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerPaymentRefunded',
  },
  {
    eventKey: 'buyer.return_approved',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnApproved',
  },
  {
    eventKey: 'buyer.return_picked_up',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnPickedUp',
  },
  {
    eventKey: 'buyer.return_pickup_failed',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnPickupFailed',
  },
  {
    eventKey: 'buyer.return_inspected',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnInspected',
  },
  {
    eventKey: 'buyer.return_refunded',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnRefunded',
  },
  {
    eventKey: 'buyer.wallet_cashout_paid',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerWalletCashoutPaid',
  },
  {
    eventKey: 'buyer.wallet_cashout_cancelled',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerWalletCashoutCancelled',
  },
  {
    eventKey: 'seller.return_coming',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerReturnComing',
  },
  {
    eventKey: 'seller.return_arrived',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerReturnArrived',
  },
  {
    eventKey: 'seller.return_inspect_reminder',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerReturnInspectReminder',
  },
  {
    eventKey: 'buyer.replacement_sent',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReplacementSent',
  },
  // plan/50 SH6: carrier returns.
  {
    eventKey: 'buyer.return_label_ready',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnLabelReady',
  },
  {
    eventKey: 'buyer.return_label_reminder',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnLabelReminder',
  },
  {
    eventKey: 'buyer.return_not_sent',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnNotSent',
  },
  {
    eventKey: 'seller.return_send_back_no_scan',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerReturnSendBackNoScan',
  },
  {
    eventKey: 'buyer.return_sending_back',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnSendingBack',
  },
  {
    eventKey: 'buyer.return_escalation_decided',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerReturnEscalationDecided',
  },
  {
    eventKey: 'seller.return_escalated',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerReturnEscalated',
  },
  {
    eventKey: 'seller.return_escalation_decided',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerReturnEscalationDecided',
  },
  {
    eventKey: 'buyer.payment_refund_failed',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerPaymentRefundFailed',
  },
  {
    eventKey: 'buyer.payment_declined',
    audience: 'buyer',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerPaymentDeclined',
  },
  {
    // C6b EX2 (plan/34 CP-D53): the 14-day warning; the buyer can turn it off.
    eventKey: 'buyer.points_expiring',
    audience: 'buyer',
    category: 'transactional',
    channels: ['email'],
    defaultChannels: ['email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerPointsExpiring',
  },
  {
    // plan/43 BM-D8: suspended, banned, reinstated, ban lifted. Always sent.
    eventKey: 'buyer.account_status',
    audience: 'buyer',
    category: 'transactional',
    channels: ['email'],
    defaultChannels: ['email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerAccountStatus',
  },
  {
    // plan/43 BM3b: self-serve deletion requested, cancelled, waiting, done. Always sent.
    eventKey: 'buyer.account_deletion',
    audience: 'buyer',
    category: 'transactional',
    channels: ['email'],
    defaultChannels: ['email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerAccountDeletion',
  },
  {
    eventKey: 'seller.order_new',
    audience: 'seller',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerOrderNew',
  },
  {
    eventKey: 'seller.order_cancelled',
    audience: 'seller',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerOrderCancelled',
  },
  {
    eventKey: 'seller.payout_sent',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerPayoutSent',
  },
  {
    eventKey: 'seller.bank_payout_failed',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerBankPayoutFailed',
  },
  {
    eventKey: 'seller.payout_held',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerPayoutHeld',
  },
  {
    eventKey: 'seller.payout_hold_released',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerPayoutHoldReleased',
  },
  {
    eventKey: 'seller.payout_reserve_changed',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerPayoutReserveChanged',
  },
  {
    eventKey: 'seller.payout_outside_recorded',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerPayoutOutsideRecorded',
  },
  {
    eventKey: 'seller.health_at_risk',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerHealthAtRisk',
  },
  {
    eventKey: 'seller.health_warning',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerHealthWarning',
  },
  {
    eventKey: 'seller.health_offers_hidden',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerHealthOffersHidden',
  },
  {
    eventKey: 'seller.health_offers_restored',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerHealthOffersRestored',
  },
  {
    eventKey: 'seller.appeal_decided',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerAppealDecided',
  },
  // plan/53 SD4 (SD-D7): Monday email, never in the bell; the seller can turn it off.
  {
    eventKey: 'seller.weekly_digest',
    audience: 'seller',
    category: 'transactional',
    channels: ['email'],
    defaultChannels: ['email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerWeeklyDigest',
  },
  {
    eventKey: 'seller.dispute_opened',
    audience: 'seller',
    category: 'transactional',
    channels: PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'push', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerDisputeOpened',
  },
  {
    eventKey: 'seller.parcel_returning',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerParcelReturning',
  },
  {
    eventKey: 'seller.carrier_no_scan',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerCarrierNoScan',
  },
  {
    eventKey: 'seller.carrier_problem',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerCarrierProblem',
  },
  {
    eventKey: 'seller.payment_declined',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerPaymentDeclined',
  },
  {
    eventKey: 'seller.ship_by_reminder',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerShipByReminder',
  },
  {
    eventKey: 'seller.hold_expiring',
    audience: 'seller',
    category: 'transactional',
    channels: NO_PUSH_ORDER_CHANNELS,
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerHoldExpiring',
  },
  {
    eventKey: 'seller.escrow_released',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerEscrowReleased',
  },
  {
    eventKey: 'buyer.message_new',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerMessageNew',
  },
  {
    eventKey: 'buyer.campaign_started',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app', 'push'],
    defaultChannels: ['in_app', 'push'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerCampaignStarted',
  },
  {
    eventKey: 'seller.message_new',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerMessageNew',
  },
  {
    eventKey: 'seller.message_unanswered',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerMessageUnanswered',
  },
  {
    eventKey: 'seller.question_new',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerQuestionNew',
  },
  {
    eventKey: 'seller.proposal_approved',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerProposalApproved',
  },
  {
    eventKey: 'seller.proposal_refused',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerProposalRefused',
  },
  {
    eventKey: 'buyer.question_answered',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerQuestionAnswered',
  },
  {
    eventKey: 'seller.campaign_update',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app'],
    defaultChannels: ['in_app'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerCampaignUpdate',
  },
  {
    eventKey: 'seller.digital_file_refused',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.sellerDigitalFileRefused',
  },
  {
    // plan/51 DG-T21: the email is locked, it is how a buyer learns their items can be downloaded.
    eventKey: 'buyer.digital_ready',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: ['email'],
    digestEligible: false,
    labelKey: 'events.buyerDigitalReady',
  },
  {
    eventKey: 'seller.digital_sold',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerDigitalSold',
  },
  {
    // DG-T20: one reminder 30 days before a bought file can no longer be downloaded.
    eventKey: 'buyer.digital_access_ending',
    audience: 'buyer',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.buyerDigitalAccessEnding',
  },
  {
    eventKey: 'seller.digital_low_keys',
    audience: 'seller',
    category: 'transactional',
    channels: ['in_app', 'email'],
    defaultChannels: ['in_app', 'email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.sellerDigitalLowKeys',
  },
  {
    eventKey: 'campaign.promo',
    audience: 'buyer',
    category: 'marketing',
    channels: ['email', 'sms'],
    defaultChannels: ['email'],
    lockedChannels: [],
    digestEligible: false,
    labelKey: 'events.campaignPromo',
    notSentYet: true,
  },
];

const HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const notificationPreferenceItemSchema = z
  .object({
    eventKey: z.string().min(1).max(100),
    channel: notificationChannelSchema,
    enabled: z.boolean(),
    quietHoursStart: z
      .string()
      .regex(HH_MM_REGEX, 'Expected HH:MM (00:00–23:59)')
      .nullable()
      .optional(),
    quietHoursEnd: z
      .string()
      .regex(HH_MM_REGEX, 'Expected HH:MM (00:00–23:59)')
      .nullable()
      .optional(),
    timezone: z.string().min(1).max(64).default('UTC'),
  })
  .refine((v) => Boolean(v.quietHoursStart) === Boolean(v.quietHoursEnd), {
    message: 'quietHoursStart and quietHoursEnd must both be set or both omitted',
  });
export type NotificationPreferenceItem = z.infer<typeof notificationPreferenceItemSchema>;

export const updateNotificationPreferencesInputSchema = z.object({
  preferences: z.array(notificationPreferenceItemSchema).min(1).max(100),
});
export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesInputSchema
>;

export const marketingOptOutInputSchema = z.object({
  disabled: z.boolean(),
});
export type MarketingOptOutInput = z.infer<typeof marketingOptOutInputSchema>;

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+={0,2}$/;

function base64UrlDecodedByteLength(value: string): number {
  if (!BASE64URL_REGEX.test(value)) return -1;
  const unpaddedLen = value.replace(/=+$/, '').length;
  return Math.floor((unpaddedLen * 3) / 4);
}

export const pushSubscriptionInputSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine((u) => u.startsWith('https://'), {
      message: 'Push endpoint must use https://',
    }),
  keys: z.object({
    p256dh: z.string().refine((v) => base64UrlDecodedByteLength(v) === 65, {
      message: 'p256dh must be a base64url-encoded 65-byte P-256 public key',
    }),
    auth: z.string().refine((v) => base64UrlDecodedByteLength(v) === 16, {
      message: 'auth must be a base64url-encoded 16-byte secret',
    }),
  }),
  userAgent: z.string().max(512).optional(),
});
export type PushSubscriptionInput = z.infer<typeof pushSubscriptionInputSchema>;

export const notificationTemplateSchema = z.object({
  id: z.string().uuid(),
  eventKey: z.string(),
  channel: notificationChannelSchema,
  locale: z.string(),
  version: z.number().int().positive(),
  subject: z.string().nullable(),
  bodyTemplate: z.string(),
  isActive: z.boolean(),
  updatedAt: z.string().datetime(),
});
export type NotificationTemplateDto = z.infer<typeof notificationTemplateSchema>;

export const upsertNotificationTemplateInputSchema = z.object({
  eventKey: z.string().trim().min(2).max(100),
  channel: notificationChannelSchema,
  locale: z.string().trim().min(2).max(16).default('en'),
  subject: z.string().trim().max(200).nullable().optional(),
  bodyTemplate: z.string().trim().min(1).max(10000),
});
export type UpsertNotificationTemplateInput = z.infer<typeof upsertNotificationTemplateInputSchema>;

export const previewNotificationTemplateInputSchema = z.object({
  subject: z.string().max(200).nullable().optional(),
  bodyTemplate: z.string().min(1).max(10000),
  sampleData: z.record(z.unknown()).default({}),
});
export type PreviewNotificationTemplateInput = z.infer<
  typeof previewNotificationTemplateInputSchema
>;

export const testSendNotificationTemplateInputSchema = z.object({
  templateId: z.string().uuid(),
  sampleData: z.record(z.unknown()).default({}),
});
export type TestSendNotificationTemplateInput = z.infer<
  typeof testSendNotificationTemplateInputSchema
>;

export function formatBadgeCount(count: number): string {
  if (count <= 0) return '0';
  return count > 99 ? '99+' : String(count);
}

export interface DefaultNotificationTemplateSeed {
  eventKey: string;
  caseLabel?: string;
  channel: NotificationChannelType;
  locale: string;
  subject: string | null;
  bodyTemplate: string;
}

const CATALOG_PARENT_KEYS: readonly string[] = NOTIFICATION_EVENT_CATALOG.map((e) => e.eventKey);

/** Maps a case-specific template key (e.g. `buyer.order_cancelled.by_buyer_card`) to its parent preference key. */
export function parentEventKey(eventKey: string): string {
  if (CATALOG_PARENT_KEYS.includes(eventKey)) return eventKey;
  const match = CATALOG_PARENT_KEYS.find((p) => eventKey.startsWith(`${p}.`));
  return match ?? eventKey;
}

/** Looks up the catalog definition for either a parent event key or any of its case keys. */
export function findNotificationEventDef(
  eventKey: string,
): NotificationEventDefinition | undefined {
  const parent = parentEventKey(eventKey);
  return NOTIFICATION_EVENT_CATALOG.find((e) => e.eventKey === parent);
}

const ATTEMPT_REASONS: ReadonlyArray<{ key: string; label: string; why: string }> = [
  { key: 'nobody_home', label: 'Nobody home', why: 'nobody was home' },
  { key: 'wrong_address', label: 'Wrong address', why: 'the address could not be found' },
  { key: 'refused', label: 'Refused', why: 'the parcel was refused' },
  { key: 'unsafe', label: 'Unsafe to deliver', why: 'it was not safe to deliver' },
  { key: 'damaged', label: 'Damaged', why: 'the parcel was damaged' },
  { key: 'other', label: 'Other problem', why: 'of a problem at the address' },
];

const SELLER_CANCEL_REASONS: ReadonlyArray<{
  key: string;
  label: string;
  sentence: string;
  restock: boolean;
}> = [
  {
    key: 'changed_mind',
    label: 'Changed mind',
    sentence: 'The buyer changed their mind.',
    restock: true,
  },
  {
    key: 'buyer_request',
    label: 'Buyer request',
    sentence: 'The buyer asked to cancel it.',
    restock: true,
  },
  { key: 'wrong_price', label: 'Wrong price', sentence: 'The price was wrong.', restock: true },
  {
    key: 'cannot_fulfil',
    label: 'Cannot fulfil',
    sentence: 'The order could not be sent.',
    restock: true,
  },
  {
    key: 'out_of_stock',
    label: 'Out of stock',
    sentence: 'The item is out of stock.',
    restock: false,
  },
  { key: 'damaged', label: 'Damaged', sentence: 'The item was damaged.', restock: false },
  { key: 'late', label: 'Late', sentence: 'The order was late.', restock: true },
  {
    key: 'hold_expired',
    label: 'Hold expired',
    sentence: 'The payment hold ran out.',
    restock: true,
  },
  {
    key: 'capture_failed',
    label: 'Capture failed',
    sentence: 'The payment failed.',
    restock: true,
  },
];

function buildSellerOrderNewSeeds(): DefaultNotificationTemplateSeed[] {
  const cases = [
    {
      key: 'seller.order_new.auto_accepted',
      caseLabel: 'Auto-accepted',
      intro:
        'You have a new order. It was accepted automatically. Please pack it by {{shipByDate}}.',
    },
    {
      key: 'seller.order_new.manual',
      caseLabel: 'Manual confirmation',
      intro: 'You have a new order. Please confirm it. Please pack it by {{shipByDate}}.',
    },
    {
      key: 'seller.order_new.auto_accepted_no_date',
      caseLabel: 'Auto-accepted (no ship-by date)',
      intro: 'You have a new order. It was accepted automatically.',
    },
    {
      key: 'seller.order_new.manual_no_date',
      caseLabel: 'Manual confirmation (no ship-by date)',
      intro: 'You have a new order. Please confirm it.',
    },
  ];
  return cases.flatMap((c) => [
    {
      eventKey: c.key,
      caseLabel: c.caseLabel,
      channel: 'email' as const,
      locale: 'en',
      subject: 'New order {{orderNumber}}',
      bodyTemplate: `${c.intro}\n\n{{itemsText}}\n\n{{sellerLink}}\n`,
    },
    {
      eventKey: c.key,
      caseLabel: c.caseLabel,
      channel: 'in_app' as const,
      locale: 'en',
      subject: null,
      bodyTemplate: 'New parcel order {{orderNumber}} received.',
    },
    {
      eventKey: c.key,
      caseLabel: c.caseLabel,
      channel: 'push' as const,
      locale: 'en',
      subject: 'New order {{orderNumber}}',
      bodyTemplate: 'You received a new parcel order {{orderNumber}}.',
    },
  ]);
}

/** A box that does not arrive; the rest of the order goes on (plan/50 SH3). */
const BOX_REFUND_TEXT = 'We refund the items in this box and their tax.';

function buildBuyerAttemptFailedSeeds(): DefaultNotificationTemplateSeed[] {
  const out: DefaultNotificationTemplateSeed[] = [
    {
      eventKey: 'buyer.attempt_failed.nobody_home_retry',
      caseLabel: 'Nobody home (retry)',
      channel: 'email',
      locale: 'en',
      subject: 'Order {{orderNumber}}: delivery attempt failed',
      bodyTemplate:
        'We could not deliver your parcel from {{sellerName}} because nobody was home.\n\nWe will try again.\n\n{{buyerLink}}\n',
    },
    {
      eventKey: 'buyer.attempt_failed.nobody_home_retry',
      caseLabel: 'Nobody home (retry)',
      channel: 'in_app',
      locale: 'en',
      subject: null,
      bodyTemplate: 'Delivery attempt #{{attemptNo}} failed for order {{orderNumber}}.',
    },
  ];

  for (const r of ATTEMPT_REASONS) {
    const cardRefund =
      r.key === 'refused'
        ? 'We refund the items and their tax. The shipping fee is not refunded.'
        : 'We refund the full amount.';
    const variants = [
      { key: `buyer.attempt_failed.${r.key}_card`, label: `${r.label} (card)`, refund: cardRefund },
      {
        key: `buyer.attempt_failed.${r.key}_cod`,
        label: `${r.label} (cash on delivery)`,
        refund: 'You have nothing to pay.',
      },
    ];
    // plan/50 SH3: one of several boxes; the others still come.
    out.push(
      {
        eventKey: `buyer.attempt_failed.${r.key}_box`,
        caseLabel: `${r.label} (one of several boxes)`,
        channel: 'email',
        locale: 'en',
        subject: 'Order {{orderNumber}}: one box could not be delivered',
        bodyTemplate: `We could not deliver one box of your order from {{sellerName}} because ${r.why}.\n\n{{itemsText}}\n\nThe box goes back to the seller. ${
          r.key === 'refused' ? cardRefund : BOX_REFUND_TEXT
        }\n\n{{buyerLink}}\n`,
      },
      {
        eventKey: `buyer.attempt_failed.${r.key}_box`,
        caseLabel: `${r.label} (one of several boxes)`,
        channel: 'in_app',
        locale: 'en',
        subject: null,
        bodyTemplate: 'Delivery attempt #{{attemptNo}} failed for order {{orderNumber}}.',
      },
    );
    for (const v of variants) {
      out.push(
        {
          eventKey: v.key,
          caseLabel: v.label,
          channel: 'email',
          locale: 'en',
          subject: 'Order {{orderNumber}} could not be delivered',
          bodyTemplate: `We could not deliver your parcel from {{sellerName}} because ${r.why}.\n\nThe parcel goes back to the seller. ${v.refund}\n\n{{buyerLink}}\n`,
        },
        {
          eventKey: v.key,
          caseLabel: v.label,
          channel: 'in_app',
          locale: 'en',
          subject: null,
          bodyTemplate: 'Delivery attempt #{{attemptNo}} failed for order {{orderNumber}}.',
        },
      );
    }
  }
  return out;
}

function buildBuyerOrderCancelledSeeds(): DefaultNotificationTemplateSeed[] {
  const whos = [
    {
      key: 'by_buyer',
      label: 'By buyer',
      intro: 'You cancelled your parcel from {{sellerName}}.',
    },
    {
      key: 'by_seller',
      label: 'By seller',
      intro: 'Your parcel from {{sellerName}} was cancelled.',
    },
    {
      key: 'by_support',
      label: 'By support',
      intro: 'Your parcel from {{sellerName}} was cancelled.',
    },
  ];
  // plan/47 RT4: a `.wallet` case for parcels paid (partly) from the Shopnetic wallet; the money
  // line comes from the worker (`{{moneyText}}`) because it depends on what the card or cash covered.
  const walletLine =
    '{{moneyText}} The {{walletFormatted}} paid from your Shopnetic wallet is back in your wallet.';
  const payments = [
    {
      key: 'card.wallet',
      label: 'card + wallet',
      money: walletLine,
    },
    {
      key: 'cash.wallet',
      label: 'cash on delivery + wallet',
      money: walletLine,
    },
    {
      key: 'card',
      label: 'card',
      money:
        'You are not charged for this parcel. The amount reserved on your card is released; your bank may need a few days to show it.',
    },
    {
      key: 'cash',
      label: 'cash on delivery',
      money: 'You have nothing to pay for this parcel.',
    },
  ];
  return whos.flatMap((w) =>
    payments.flatMap((pm) => {
      const eventKey = `buyer.order_cancelled.${w.key}_${pm.key}`;
      const caseLabel = `${w.label} (${pm.label})`;
      return [
        {
          eventKey,
          caseLabel,
          channel: 'email' as const,
          locale: 'en',
          subject: 'Order {{orderNumber}}: parcel from {{sellerName}} cancelled',
          bodyTemplate: `${w.intro}\n\n{{itemsText}}\n\n${pm.money}\n\n{{buyerLink}}\n`,
        },
        {
          eventKey,
          caseLabel,
          channel: 'in_app' as const,
          locale: 'en',
          subject: null,
          bodyTemplate: 'Order {{orderNumber}} from {{sellerName}} was cancelled.',
        },
      ];
    }),
  );
}

function buildSellerOrderCancelledSeeds(): DefaultNotificationTemplateSeed[] {
  const whos = [
    {
      key: 'by_buyer',
      label: 'By buyer',
      intro: 'The buyer cancelled this order. Please do not send it.',
    },
    {
      key: 'by_support',
      label: 'By support',
      intro: 'This order was cancelled. Please do not send it.',
    },
  ];
  const reasons: Array<{
    key: string | null;
    label: string;
    sentence: string | null;
    restock: boolean;
  }> = [{ key: null, label: 'No reason', sentence: null, restock: true }, ...SELLER_CANCEL_REASONS];
  return whos.flatMap((w) =>
    reasons.flatMap((r) => {
      const eventKey = r.key
        ? `seller.order_cancelled.${w.key}_${r.key}`
        : `seller.order_cancelled.${w.key}`;
      const caseLabel = r.key ? `${w.label} — ${r.label}` : w.label;
      const parts = [
        w.intro,
        r.sentence,
        '{{itemsText}}',
        r.restock ? 'The items are back in your stock.' : null,
        '{{sellerLink}}',
      ].filter((p): p is string => p !== null);
      return [
        {
          eventKey,
          caseLabel,
          channel: 'email' as const,
          locale: 'en',
          subject: 'Order {{orderNumber}} was cancelled',
          bodyTemplate: `${parts.join('\n\n')}\n`,
        },
        {
          eventKey,
          caseLabel,
          channel: 'in_app' as const,
          locale: 'en',
          subject: null,
          bodyTemplate: 'Order {{orderNumber}} was cancelled.',
        },
        {
          eventKey,
          caseLabel,
          channel: 'push' as const,
          locale: 'en',
          subject: 'Order {{orderNumber}} was cancelled',
          bodyTemplate: 'Order {{orderNumber}} was cancelled.',
        },
      ];
    }),
  );
}

export const DEFAULT_NOTIFICATION_TEMPLATES: readonly DefaultNotificationTemplateSeed[] = [
  ...buildSellerOrderNewSeeds(),
  {
    eventKey: 'buyer.order_confirmed.card',
    caseLabel: 'Card',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed by {{sellerName}}',
    bodyTemplate:
      '{{sellerName}} confirmed your order and is getting it ready.\n\n{{itemsText}}\n\nYour card is charged when the parcel leaves the seller.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed.card',
    caseLabel: 'Card',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} confirmed by {{sellerName}}.',
  },
  {
    eventKey: 'buyer.order_confirmed.cod',
    caseLabel: 'Cash on delivery',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed by {{sellerName}}',
    bodyTemplate:
      '{{sellerName}} confirmed your order and is getting it ready.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed.cod',
    caseLabel: 'Cash on delivery',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} confirmed by {{sellerName}}.',
  },
  // plan/50 SH4b: a carrier box is charged when its label is bought and has no delivery code.
  {
    eventKey: 'buyer.order_confirmed.carrier',
    caseLabel: 'Card, delivered by carrier',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed by {{sellerName}}',
    bodyTemplate:
      '{{sellerName}} confirmed your order and is getting it ready.\n\n{{itemsText}}\n\nA carrier delivers it. Your card is charged when the seller buys the shipping label.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed.carrier',
    caseLabel: 'Card, delivered by carrier',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} confirmed by {{sellerName}}.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.card',
    caseLabel: 'Card (delivery code)',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate:
      'Your parcel from {{sellerName}} is on its way.\n\n{{itemsText}}\n\nYou will need a delivery code. You find it on your order page. Tell it to our delivery staff when you receive the parcel, and to nobody before that.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_picked_up.card',
    caseLabel: 'Card (delivery code)',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.card',
    caseLabel: 'Card (delivery code)',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate: 'Your parcel from {{sellerName}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.cod',
    caseLabel: 'Cash on delivery',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate:
      'Your parcel from {{sellerName}} is on its way.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_picked_up.cod',
    caseLabel: 'Cash on delivery',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.cod',
    caseLabel: 'Cash on delivery',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate: 'Your parcel from {{sellerName}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.carrier',
    caseLabel: 'Delivered by carrier',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate:
      'Your parcel from {{sellerName}} is on its way with the carrier.\n\n{{itemsText}}\n\nThe tracking number is on your order page.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_picked_up.carrier',
    caseLabel: 'Delivered by carrier',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up.carrier',
    caseLabel: 'Delivered by carrier',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate: 'Your parcel from {{sellerName}} is on its way.',
  },
  ...buildBuyerAttemptFailedSeeds(),
  {
    eventKey: 'seller.parcel_returning.stopped',
    caseLabel: 'Stopped by support',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is coming back',
    bodyTemplate:
      'Our team stopped the delivery of this parcel. It is coming back to you.\n\n{{itemsText}}\n\nWhen you have it, mark it as received back.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.parcel_returning.stopped',
    caseLabel: 'Stopped by support',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is coming back.',
  },
  {
    eventKey: 'seller.parcel_returning.undeliverable',
    caseLabel: 'Undeliverable',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is coming back',
    bodyTemplate:
      'This parcel could not be delivered and is coming back to you.\n\n{{itemsText}}\n\nWhen you have it, mark it as received back.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.parcel_returning.undeliverable',
    caseLabel: 'Undeliverable',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is coming back.',
  },
  {
    eventKey: 'seller.carrier_no_scan',
    caseLabel: 'No carrier scan after 3 days',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: carrier has not scanned your box',
    bodyTemplate:
      'The carrier has not scanned your box for order {{orderNumber}} yet.\n\n{{itemsText}}\n\nHand the box to the carrier or check the tracking.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.carrier_no_scan',
    caseLabel: 'No carrier scan after 3 days',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Carrier has not scanned your box for order {{orderNumber}} yet.',
  },
  {
    eventKey: 'seller.carrier_problem',
    caseLabel: 'Carrier delivery problem',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Carrier reported a delivery problem for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.parcel_stopped.card',
    caseLabel: 'Card',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} stopped',
    bodyTemplate:
      'We stopped the delivery of your parcel from {{sellerName}}. It goes back to the seller.\n\n{{itemsText}}\n\nWe refund the full amount.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_stopped.box',
    caseLabel: 'One of several boxes',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box from {{sellerName}} stopped',
    bodyTemplate:
      'We stopped the delivery of one box of your order from {{sellerName}}. It goes back to the seller.\n\n{{itemsText}}\n\nWe refund the items in this box and their tax.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.box_by_buyer',
    caseLabel: 'One box by buyer',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'You cancelled one box of your order from {{sellerName}}.\n\n{{itemsText}}\n\nWe refund the items in this box and their tax. The rest of your order is not changed.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.box_by_seller',
    caseLabel: 'One box by seller',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'One box of your order from {{sellerName}} was cancelled.\n\n{{itemsText}}\n\nWe refund the items in this box and their tax. The rest of your order is not changed.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.box_by_support',
    caseLabel: 'One box by support',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'One box of your order from {{sellerName}} was cancelled.\n\n{{itemsText}}\n\nWe refund the items in this box and their tax. The rest of your order is not changed.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'seller.order_cancelled.box_by_buyer',
    caseLabel: 'One box by buyer',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'The buyer cancelled one box of this order. Please do not send it.\n\n{{itemsText}}\n\nThe buyer gets a refund for these items. The rest of the order is not changed.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_cancelled.box_by_system',
    caseLabel: 'One box not packed in time',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'One box of this order was not packed in time, so it was cancelled. Please do not send it.\n\n{{itemsText}}\n\nThe buyer gets a refund for these items. The rest of the order is not changed.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_cancelled.box_by_support',
    caseLabel: 'One box by support',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: one box cancelled',
    bodyTemplate:
      'One box of this order was cancelled. Please do not send it.\n\n{{itemsText}}\n\nThe buyer gets a refund for these items. The rest of the order is not changed.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed.box_later',
    caseLabel: 'Some items sent later',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: some items come later',
    bodyTemplate:
      '{{sellerName}} sends some items of your order in another box. They leave the seller by {{shipByDate}}.\n\n{{itemsText}}\n\nYou do not pay more for delivery.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_stopped.cod',
    caseLabel: 'Cash on delivery',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} stopped',
    bodyTemplate:
      'We stopped the delivery of your parcel from {{sellerName}}. It goes back to the seller.\n\n{{itemsText}}\n\nYou have nothing to pay.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} was delivered',
    bodyTemplate:
      'Your parcel from {{sellerName}} was delivered.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} was delivered.',
  },
  {
    eventKey: 'buyer.parcel_delivered',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} was delivered',
    bodyTemplate: 'Your parcel from {{sellerName}} was delivered.',
  },
  ...buildBuyerOrderCancelledSeeds(),
  ...buildSellerOrderCancelledSeeds(),
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your card for your parcel from {{sellerName}}. Your bank may need a few days to show it.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_approved',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} approved',
    bodyTemplate:
      'Your return request {{returnNumber}} for order {{orderNumber}} has been approved.\n\nYour 6-digit return code is on the return page. Give it to our delivery staff when they pick up your item.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_approved',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} approved. Your pickup code is on the return page.',
  },
  {
    eventKey: 'seller.return_coming',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} coming for order {{orderNumber}}',
    bodyTemplate:
      'A return ({{returnNumber}}) was requested for order {{orderNumber}}.\n\nReason: {{reasonSummary}}\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_coming',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} requested for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.return_picked_up',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} picked up',
    bodyTemplate:
      'Our delivery staff picked up your return {{returnNumber}} for order {{orderNumber}} and are bringing it to the seller.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_picked_up',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} picked up and on its way to the seller.',
  },
  {
    eventKey: 'buyer.return_pickup_failed.retry',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} pickup attempt failed',
    bodyTemplate:
      'We could not pick up your return {{returnNumber}} ({{reasonText}}). We will try again.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_pickup_failed.retry',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} pickup attempt failed. We will try again.',
  },
  {
    eventKey: 'buyer.return_pickup_failed.cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} cancelled after 3 pickup attempts',
    bodyTemplate:
      'Return {{returnNumber}} was cancelled after 3 failed pickup attempts ({{reasonText}}). You can request a new return if you are still inside the return window.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_pickup_failed.cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} was cancelled after 3 failed pickup attempts.',
  },
  {
    eventKey: 'seller.return_arrived',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} delivered to you for inspection',
    bodyTemplate:
      'Return {{returnNumber}} for order {{orderNumber}} has been handed over to you. Please inspect it by {{deadlineAt}}, otherwise it will be accepted automatically.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_arrived',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} arrived. Please inspect before {{deadlineAt}}.',
  },
  {
    eventKey: 'seller.return_inspect_reminder',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: inspect return {{returnNumber}} within 24 hours',
    bodyTemplate:
      'Return {{returnNumber}} for order {{orderNumber}} will be accepted automatically at {{deadlineAt}} if not inspected.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_inspect_reminder',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Reminder: inspect return {{returnNumber}} before {{deadlineAt}}.',
  },
  {
    eventKey: 'buyer.return_inspected.accepted',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} accepted',
    bodyTemplate:
      'Your return {{returnNumber}} for order {{orderNumber}} was accepted. Your refund will follow shortly.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_inspected.accepted',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} accepted. Your refund will follow.',
  },
  {
    eventKey: 'buyer.return_inspected.partly_rejected',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} partly accepted',
    bodyTemplate:
      'Some items in return {{returnNumber}} were accepted (your refund will follow) and some were rejected. If you disagree, you can ask Shopnetic to review the rejected items until {{escalationDeadline}}; after that they are sent back to you.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_inspected.partly_rejected',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} partly accepted. Check the return page for details.',
  },
  {
    eventKey: 'buyer.return_inspected.rejected',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} rejected',
    bodyTemplate:
      'Your return {{returnNumber}} for order {{orderNumber}} was rejected after inspection. If you disagree, you can ask Shopnetic to review until {{escalationDeadline}}; after that the items are sent back to you.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_inspected.rejected',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} was rejected after inspection.',
  },
  {
    eventKey: 'buyer.return_refunded',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for return {{returnNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your card for return {{returnNumber}} (order {{orderNumber}}). Your bank may need a few days to show it. The credit note is attached.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_refunded',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} issued for return {{returnNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} issued for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate: 'We refunded {{amountFormatted}} for your parcel from {{sellerName}}.',
  },
  // plan/47 RT4: refunds that went (partly) to the Shopnetic wallet.
  {
    eventKey: 'buyer.payment_refunded.wallet',
    caseLabel: 'To wallet',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your Shopnetic wallet for your parcel from {{sellerName}}. You can use it at checkout or cash it out.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_refunded.wallet',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} added to your wallet for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refunded.wallet',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate: 'We added {{amountFormatted}} to your Shopnetic wallet.',
  },
  {
    eventKey: 'buyer.payment_refunded.split',
    caseLabel: 'Card and wallet',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} for your parcel from {{sellerName}}: {{cardFormatted}} to your card and {{walletFormatted}} to your Shopnetic wallet. Your bank may need a few days to show the card part.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_refunded.split',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate:
      'Refund of {{amountFormatted}} issued for order {{orderNumber}} ({{walletFormatted}} to your wallet).',
  },
  {
    eventKey: 'buyer.payment_refunded.split',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{cardFormatted}} to your card and {{walletFormatted}} to your wallet.',
  },
  {
    eventKey: 'buyer.return_refunded.wallet',
    caseLabel: 'To wallet',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for return {{returnNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your Shopnetic wallet for return {{returnNumber}} (order {{orderNumber}}). You can use it at checkout or cash it out. The credit note is attached.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_refunded.wallet',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} for return {{returnNumber}} added to your wallet.',
  },
  {
    eventKey: 'buyer.return_refunded.split',
    caseLabel: 'Card and wallet',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for return {{returnNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} for return {{returnNumber}} (order {{orderNumber}}): {{cardFormatted}} to your card and {{walletFormatted}} to your Shopnetic wallet. Your bank may need a few days to show the card part. The credit note is attached.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_refunded.split',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate:
      'Refund of {{amountFormatted}} issued for return {{returnNumber}} ({{walletFormatted}} to your wallet).',
  },
  {
    eventKey: 'buyer.replacement_sent',
    channel: 'email',
    locale: 'en',
    subject: 'Your replacement for return {{returnNumber}} is on its way',
    bodyTemplate:
      'The seller accepted return {{returnNumber}}. A replacement parcel at no charge is being prepared for order {{orderNumber}}; you will get a delivery code when it is on its way.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.replacement_sent',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Replacement for return {{returnNumber}} is being prepared.',
  },
  {
    eventKey: 'buyer.replacement_sent.unavailable',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: refund instead of a replacement',
    bodyTemplate:
      'The item for return {{returnNumber}} is out of stock now, so we refund you instead of sending a replacement.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.replacement_sent.unavailable',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: out of stock, refunded instead of replaced.',
  },
  {
    eventKey: 'buyer.replacement_sent.failed',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: refund instead of a replacement',
    bodyTemplate:
      'The replacement parcel for return {{returnNumber}} could not be delivered, so we refund you instead.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.replacement_sent.failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: replacement not delivered, refunded instead.',
  },
  {
    eventKey: 'buyer.replacement_sent.cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: refund instead of a replacement',
    bodyTemplate:
      'The replacement parcel for return {{returnNumber}} was cancelled, so we refund you instead.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.replacement_sent.cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: replacement cancelled, refunded instead.',
  },
  {
    eventKey: 'buyer.return_sending_back',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: items coming back to you',
    bodyTemplate:
      'The rejected items of return {{returnNumber}} are being sent back to you at no charge.\nYour 6-digit code will be on the return page when they are on their way. Give it to our delivery staff.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_sending_back',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Rejected items of return {{returnNumber}} are coming back to you.',
  },
  // plan/50 SH6: carrier returns (the label, its reminder, a return never sent, send-back).
  {
    eventKey: 'buyer.return_approved.carrier',
    caseLabel: 'By carrier',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} approved',
    bodyTemplate:
      'Your return request {{returnNumber}} for order {{orderNumber}} has been approved.\n\nA carrier takes it back to the seller. We email you the return label when it is ready: print it, stick it on the box and drop the box off with the carrier.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_approved.carrier',
    caseLabel: 'By carrier',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} approved. Your return label comes soon.',
  },
  {
    eventKey: 'buyer.return_label_ready',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: your return label is ready',
    bodyTemplate:
      'Your return label for return {{returnNumber}} (order {{orderNumber}}) is ready.\n\nOpen the return page, print the label and stick it on the box. Drop the box off with the carrier within {{keepDays}} days.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_label_ready',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: your return label is ready to print.',
  },
  {
    eventKey: 'buyer.return_label_reminder',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: please drop off your box',
    bodyTemplate:
      'You have not sent return {{returnNumber}} (order {{orderNumber}}) yet.\n\nPlease drop the box off with the carrier by {{lastDayDate}}. After that day the return is cancelled.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_label_reminder',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: drop off your box by {{lastDayDate}}.',
  },
  {
    eventKey: 'buyer.return_not_sent',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} cancelled',
    bodyTemplate:
      'Return {{returnNumber}} (order {{orderNumber}}) was cancelled because the box was not sent within {{keepDays}} days. Nothing was charged.\n\nIf you still want to return the items, you can ask for a new return while the return window is open.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_not_sent',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} cancelled: the box was not sent.',
  },
  {
    eventKey: 'buyer.return_picked_up.carrier',
    caseLabel: 'By carrier',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} is on its way',
    bodyTemplate:
      'The carrier has your return {{returnNumber}} for order {{orderNumber}} and is taking it to the seller.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_picked_up.carrier',
    caseLabel: 'By carrier',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} is with the carrier, on its way to the seller.',
  },
  {
    eventKey: 'buyer.return_sending_back.carrier',
    caseLabel: 'By carrier',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: items coming back to you',
    bodyTemplate:
      'The rejected items of return {{returnNumber}} are being sent back to you by carrier at no charge.\nThe tracking is on the return page once the seller has sent them.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_sending_back.carrier',
    caseLabel: 'By carrier',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Rejected items of return {{returnNumber}} are coming back to you.',
  },
  {
    eventKey: 'seller.return_send_back_no_scan',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: carrier has not scanned your send-back',
    bodyTemplate:
      'The carrier has not scanned the send-back box of return {{returnNumber}} (order {{orderNumber}}) yet.\n\nHand the box to the carrier or check the tracking.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_send_back_no_scan',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}}: carrier has not scanned your send-back box.',
  },
  {
    eventKey: 'buyer.return_escalation_decided.refund',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: Shopnetic decided',
    bodyTemplate:
      'We reviewed return {{returnNumber}} and decided in your favour. Your refund for the rejected items will follow shortly.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_escalation_decided.refund',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} reviewed: you will be refunded.',
  },
  {
    eventKey: 'buyer.return_escalation_decided.uphold',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: Shopnetic decided',
    bodyTemplate:
      'We reviewed return {{returnNumber}} and agree with the seller. The rejected items are being sent back to you at no charge; your code will be on the return page.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.return_escalation_decided.uphold',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} reviewed: the items come back to you.',
  },
  {
    eventKey: 'seller.return_escalated',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}} sent to Shopnetic for review',
    bodyTemplate:
      'The buyer asked Shopnetic to review your rejection of return {{returnNumber}} (case {{caseNumber}}).\nOur staff decide with your inspection notes and photos; keep the items until then.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_escalated',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} was sent to Shopnetic for review.',
  },
  {
    eventKey: 'seller.return_escalation_decided.refund',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: Shopnetic decided',
    bodyTemplate:
      'We reviewed return {{returnNumber}} and refunded the buyer for the items you rejected. The refund and the pickup fee are taken from your balance; keep the items.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_escalation_decided.refund',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} reviewed: the buyer is refunded.',
  },
  {
    eventKey: 'seller.return_escalation_decided.uphold',
    channel: 'email',
    locale: 'en',
    subject: 'Return {{returnNumber}}: Shopnetic decided',
    bodyTemplate:
      'We reviewed return {{returnNumber}} and agree with your rejection. Our delivery staff will collect the items from you and take them back to the buyer.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.return_escalation_decided.uphold',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Return {{returnNumber}} reviewed: your rejection stands.',
  },
  {
    eventKey: 'buyer.wallet_cashout_paid',
    channel: 'email',
    locale: 'en',
    subject: 'Your wallet cash-out of {{amountFormatted}} was paid',
    bodyTemplate:
      'Shopnetic paid your wallet cash-out of {{amountFormatted}} on {{paidOn}} (reference {{reference}}). It may take a few days to reach you.\n\n{{walletLink}}\n',
  },
  {
    eventKey: 'buyer.wallet_cashout_paid',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Wallet cash-out of {{amountFormatted}} paid.',
  },
  {
    eventKey: 'buyer.wallet_cashout_cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Your wallet cash-out of {{amountFormatted}} was cancelled',
    bodyTemplate:
      'Shopnetic cancelled your wallet cash-out request of {{amountFormatted}}. The money is still in your wallet.\n\nReason: {{reason}}\n\n{{walletLink}}\n',
  },
  {
    eventKey: 'buyer.wallet_cashout_cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate:
      'Wallet cash-out of {{amountFormatted}} cancelled. The money is still in your wallet.',
  },
  {
    eventKey: 'buyer.payment_refund_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund failed for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_declined.retry',
    caseLabel: 'Retryable',
    channel: 'email',
    locale: 'en',
    subject: 'Payment problem with order {{orderNumber}}',
    bodyTemplate:
      'We could not charge {{amountFormatted}} to your card for your parcel from {{sellerName}}. You were not charged and the parcel was not sent.\n\nWe may try again. You can also cancel this parcel on your order page.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_declined.retry',
    caseLabel: 'Retryable',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_declined.final',
    caseLabel: 'Final decline',
    channel: 'email',
    locale: 'en',
    subject: 'Payment problem with order {{orderNumber}}',
    bodyTemplate:
      'We could not charge {{amountFormatted}} to your card for your parcel from {{sellerName}}. You were not charged and the parcel was not sent.\n\nYou can cancel this parcel on your order page.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_declined.final',
    caseLabel: 'Final decline',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.points_expiring',
    channel: 'email',
    locale: 'en',
    subject: '{{points}} Shopnetic points expire on {{expiresOn}}',
    bodyTemplate:
      '{{points}} of your points ({{valueFormatted}}) expire on {{expiresOn}}.\n\nUse them at checkout before then: 100 points = $1, up to half of the items.\n\n{{pointsLink}}\n',
  },
  {
    eventKey: 'buyer.account_status.suspended',
    caseLabel: 'Suspended',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account is suspended',
    bodyTemplate:
      'Your Shopnetic account has been suspended. You cannot sign in or buy for now.\n\n{{noteToBuyer}}Parcels already on the way will still be delivered.\n\nIf you think this is a mistake, please contact Shopnetic support.\n',
  },
  {
    eventKey: 'buyer.account_status.banned',
    caseLabel: 'Banned',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account is closed',
    bodyTemplate:
      'Your Shopnetic account has been closed. You can no longer sign in or buy.\n\n{{noteToBuyer}}Parcels already on the way will still be delivered.\n\nIf you think this is a mistake, please contact Shopnetic support.\n',
  },
  {
    eventKey: 'buyer.account_status.reinstated',
    caseLabel: 'Reinstated',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account is active again',
    bodyTemplate:
      'Your Shopnetic account is active again. You can sign in and shop as before.\n\n{{noteToBuyer}}{{signInLink}}\n',
  },
  {
    eventKey: 'buyer.account_status.unbanned',
    caseLabel: 'Ban lifted',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account is open again',
    bodyTemplate:
      'Your Shopnetic account has been opened again. You can sign in and shop as before.\n\n{{noteToBuyer}}{{signInLink}}\n',
  },
  {
    eventKey: 'buyer.account_deletion.requested',
    caseLabel: 'Requested',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account will be deleted on {{dueOn}}',
    bodyTemplate:
      'You asked us to delete your Shopnetic account. It will be deleted on {{dueOn}}, and you have been signed out on every device.\n\nChanged your mind? Sign in before then and choose to keep your account.\n\n{{signInLink}}\n\nIf you did not ask for this, sign in and keep your account, then change your password.\n',
  },
  {
    eventKey: 'buyer.account_deletion.cancelled',
    caseLabel: 'Cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account will not be deleted',
    bodyTemplate:
      'You signed in and kept your Shopnetic account, so it will not be deleted. Nothing else changed.\n',
  },
  {
    eventKey: 'buyer.account_deletion.waiting',
    caseLabel: 'Waiting',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account will be deleted when your orders are finished',
    bodyTemplate:
      'Your Shopnetic account is due to be deleted, but some of your orders or a dispute are not finished yet. We will delete it as soon as they are, and send you one more email then.\n\nYou can still sign in and keep your account.\n\n{{signInLink}}\n',
  },
  {
    eventKey: 'buyer.account_deletion.done',
    caseLabel: 'Done',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account is deleted',
    bodyTemplate:
      'Your Shopnetic account is deleted. Your personal details are removed; order records are kept as the law requires, without your name or street address.\n\nThis is the last email we send to this address. Thank you for shopping with us.\n',
  },
  {
    eventKey: 'seller.payment_declined.retry',
    caseLabel: 'Retryable',
    channel: 'email',
    locale: 'en',
    subject: 'Payment declined for order {{orderNumber}}',
    bodyTemplate:
      "The buyer's payment was declined at pickup, so the parcel stays with you. We may try again.\n\n{{sellerLink}}\n",
  },
  {
    eventKey: 'seller.payment_declined.retry',
    caseLabel: 'Retryable',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Buyer payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.payment_declined.final',
    caseLabel: 'Final decline',
    channel: 'email',
    locale: 'en',
    subject: 'Payment declined for order {{orderNumber}}',
    bodyTemplate:
      "The buyer's payment was declined for the last time. The parcel will not be picked up. Please cancel the order.\n\n{{sellerLink}}\n",
  },
  {
    eventKey: 'seller.payment_declined.final',
    caseLabel: 'Final decline',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Buyer payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder.due',
    caseLabel: 'Due tomorrow',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: pack order {{orderNumber}} by tomorrow',
    bodyTemplate:
      'Please pack this order and mark it as packed by tomorrow.\n\nShip-by date: {{shipByDate}}.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.due',
    caseLabel: 'Due tomorrow',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue',
    caseLabel: 'Due today',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: order {{orderNumber}} is due today',
    bodyTemplate:
      'Please pack this order and mark it as packed today.\n\nShip-by date: {{shipByDate}}.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue',
    caseLabel: 'Due today',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder.due_no_date',
    caseLabel: 'Due tomorrow (no ship-by date)',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: pack order {{orderNumber}} by tomorrow',
    bodyTemplate:
      'Please pack this order and mark it as packed by tomorrow.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.due_no_date',
    caseLabel: 'Due tomorrow (no ship-by date)',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue_no_date',
    caseLabel: 'Due today (no ship-by date)',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: order {{orderNumber}} is due today',
    bodyTemplate:
      'Please pack this order and mark it as packed today.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue_no_date',
    caseLabel: 'Due today (no ship-by date)',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder.due_many',
    caseLabel: 'Several due tomorrow',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: pack {{count}} orders by tomorrow',
    bodyTemplate:
      'Please pack these {{count}} orders and mark them as packed by tomorrow. New ones need to be confirmed first.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.due_many',
    caseLabel: 'Several due tomorrow',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Pack {{count}} orders by tomorrow.',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue_many',
    caseLabel: 'Several due today',
    channel: 'email',
    locale: 'en',
    subject: 'Reminder: pack {{count}} orders today',
    bodyTemplate:
      'Please pack these {{count}} orders and mark them as packed today. New ones need to be confirmed first.\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder.overdue_many',
    caseLabel: 'Several due today',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Pack {{count}} orders today.',
  },
  {
    eventKey: 'seller.hold_expiring',
    channel: 'email',
    locale: 'en',
    subject: 'Action needed: card hold for order {{orderNumber}} expires in 2 days',
    bodyTemplate:
      "The buyer's card hold expires in 2 days. Please pack this order soon so it can be picked up before it is cancelled.\n\n{{itemsText}}\n\n{{sellerLink}}\n",
  },
  {
    eventKey: 'seller.hold_expiring',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Card hold for order {{orderNumber}} expires in 2 days.',
  },
  {
    eventKey: 'seller.escrow_released',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Escrow funds released for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.payout_sent',
    channel: 'email',
    locale: 'en',
    subject: 'Payout sent: {{amountText}}',
    bodyTemplate:
      'Shopnetic sent {{amountText}} to your Stripe account on {{dateText}}. Stripe pays it to your bank on its own schedule.\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.payout_sent',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payout of {{amountText}} sent to your Stripe account.',
  },
  {
    eventKey: 'seller.bank_payout_failed',
    channel: 'email',
    locale: 'en',
    subject: 'Stripe could not send money to your bank',
    bodyTemplate:
      'Stripe could not send money to your bank. Update your bank details in Stripe: open Balance in your seller account and choose "Open Stripe".\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.bank_payout_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Stripe could not send money to your bank. Update your bank details in Stripe.',
  },
  {
    eventKey: 'seller.payout_held',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic payouts are on hold',
    bodyTemplate:
      'Shopnetic put your payouts on hold. Reason: {{reason}}\n\nYour balance stays in your account and is paid when the hold ends.\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.payout_held',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your payouts are on hold: {{reason}}',
  },
  {
    eventKey: 'seller.payout_hold_released',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic payouts are back on',
    bodyTemplate:
      'Shopnetic ended the hold on your payouts. Your balance is paid in the next weekly payout.\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.payout_hold_released',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your payouts are back on.',
  },
  {
    eventKey: 'seller.payout_reserve_changed',
    channel: 'email',
    locale: 'en',
    subject: 'Your payout reserve changed',
    bodyTemplate: '{{reserveText}} Reason: {{reason}}\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.payout_reserve_changed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your payout reserve changed. {{reserveText}}',
  },
  {
    eventKey: 'seller.payout_outside_recorded',
    channel: 'email',
    locale: 'en',
    subject: 'Payment recorded: {{amountText}}',
    bodyTemplate:
      'Shopnetic paid you {{amountText}} outside Stripe (reference {{reference}}). It is taken off your available balance.\n\n{{balanceLink}}\n',
  },
  {
    eventKey: 'seller.payout_outside_recorded',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payment of {{amountText}} recorded outside Stripe (reference {{reference}}).',
  },
  {
    eventKey: 'seller.weekly_digest',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic week: {{weekText}}',
    bodyTemplate:
      'Last week ({{weekText}})\n{{salesText}}\n\nTo do\n{{tasksText}}\n\nAccount health\n{{healthText}}\n\n{{dashboardLink}}\n\nTurn this email off: {{settingsLink}}\n',
  },
  {
    eventKey: 'seller.health_at_risk',
    channel: 'email',
    locale: 'en',
    subject: 'Your Shopnetic account health is at risk',
    bodyTemplate:
      'Close to the limit: {{metricsText}}. Look at your account health now to keep it in.\n\n{{healthLink}}\n',
  },
  {
    eventKey: 'seller.health_at_risk',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Account health at risk, close to the limit: {{metricsText}}',
  },
  {
    eventKey: 'seller.health_warning',
    channel: 'email',
    locale: 'en',
    subject: 'Action needed: your Shopnetic account health is Poor',
    bodyTemplate:
      'Over the limit: {{metricsText}}. If this is still the case on {{hideOn}}, your offers will be hidden from buyers until things improve.\n\n{{healthLink}}\n',
  },
  {
    eventKey: 'seller.health_warning',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate:
      'Account health is Poor. Offers will be hidden on {{hideOn}} if it does not improve.',
  },
  {
    eventKey: 'seller.health_offers_hidden',
    channel: 'email',
    locale: 'en',
    subject: 'Your offers are hidden from buyers',
    bodyTemplate:
      'Your account health has been Poor for 14 days, so Shopnetic hid your offers from buyers (offers hidden: {{hiddenOfferCount}}). Open parcels still need to be sent. Your offers come back after 7 days in a row of good health. You can also send one appeal.\n\n{{healthLink}}\n',
  },
  {
    eventKey: 'seller.health_offers_hidden',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Offers hidden because of account health: {{hiddenOfferCount}}.',
  },
  {
    eventKey: 'seller.health_offers_restored',
    channel: 'email',
    locale: 'en',
    subject: 'Your offers are back',
    bodyTemplate: 'Your offers are visible to buyers again.\n\n{{healthLink}}\n',
  },
  {
    eventKey: 'seller.health_offers_restored',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your offers are back.',
  },
  {
    eventKey: 'seller.appeal_decided',
    channel: 'email',
    locale: 'en',
    subject: 'Your appeal was answered',
    bodyTemplate: 'Shopnetic {{outcomeText}} your appeal.\n\n{{note}}\n\n{{healthLink}}\n',
  },
  {
    eventKey: 'seller.appeal_decided',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your appeal was {{outcome}}.',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'email',
    locale: 'en',
    subject: 'A-to-Z dispute {{caseNumber}} opened',
    bodyTemplate:
      'Dispute {{caseNumber}} has been opened for order {{orderNumber}}. Please respond within 72 hours.\n',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Dispute {{caseNumber}} opened for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.dispute_opened',
    channel: 'push',
    locale: 'en',
    subject: 'Dispute {{caseNumber}} opened',
    bodyTemplate: 'A-to-Z dispute opened for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.message_new',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'New message from seller.',
  },
  {
    eventKey: 'buyer.campaign_started',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: '{{campaignName}} has started',
  },
  {
    eventKey: 'buyer.campaign_started',
    channel: 'push',
    locale: 'en',
    subject: '{{campaignName}} has started',
    bodyTemplate: 'Deals are live now. Tap to shop.',
  },
  {
    eventKey: 'seller.message_new',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'New message from buyer.',
  },
  {
    eventKey: 'seller.message_unanswered',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'A buyer message has been waiting over 24 hours.',
  },
  {
    eventKey: 'seller.question_new',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'New question about {{productTitle}}.',
  },
  {
    eventKey: 'seller.proposal_approved',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your product {{productTitle}} is approved. Add stock to start selling.',
  },
  {
    eventKey: 'seller.proposal_refused',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your product {{productTitle}} needs changes. See the note from our staff.',
  },
  {
    eventKey: 'buyer.question_answered',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your question about {{productTitle}} has an answer.',
  },
  {
    eventKey: 'seller.campaign_update',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'News about your offers in {{campaignName}}.',
  },
  {
    eventKey: 'seller.digital_file_refused',
    channel: 'email',
    locale: 'en',
    subject: 'A file was refused: {{fileName}}',
    bodyTemplate:
      'Our virus check refused the file {{fileName}}. It cannot be sold.\n\nRemove it and upload a clean copy.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.digital_file_refused',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'The file {{fileName}} was refused by the virus check.',
  },
  // plan/51 DG-T21: digital parts. No key and no download link in any of them (DG-T13).
  {
    eventKey: 'buyer.digital_ready',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: your digital items are ready',
    bodyTemplate:
      'Your digital items from {{sellerName}} are ready. Download your files or show your key on your order page, or in My downloads.\n\n{{itemsText}}\n\nOnce you download a file or show a key, it can no longer be returned.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.digital_ready',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Your digital items for order {{orderNumber}} are ready.',
  },
  {
    eventKey: 'seller.digital_sold',
    channel: 'email',
    locale: 'en',
    subject: 'Sold: order {{orderNumber}}',
    bodyTemplate:
      'You sold digital items. The buyer was charged and can download them now. You have nothing to send.\n\n{{itemsText}}\n\n{{earnsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.digital_sold',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}}: digital items sold.',
  },
  {
    eventKey: 'buyer.digital_access_ending',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: download your files before {{endsOn}}',
    bodyTemplate:
      'You can download your files from {{sellerName}} until {{endsOn}}. After that the download links stop working, so keep a copy of what you need.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.digital_access_ending',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}}: download your files before {{endsOn}}.',
  },
  {
    eventKey: 'seller.digital_low_keys',
    channel: 'email',
    locale: 'en',
    subject: 'Keys running out: {{title}}',
    bodyTemplate:
      'Only {{keysLeft}} keys are left for {{title}}. When none are left, the offer shows as out of stock.\n\nAdd keys to keep selling.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.digital_low_keys',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Only {{keysLeft}} keys left for {{title}}.',
  },
  // plan/55 FR-P8: the payment check. Neutral texts: they never say why.
  {
    eventKey: 'buyer.order_confirmed.check_done',
    caseLabel: 'Payment check done',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is confirmed',
    bodyTemplate:
      'Thank you for waiting. We have finished checking your order and it goes on as normal.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.payment_check',
    caseLabel: 'Payment check: could not be confirmed',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} could not be confirmed',
    bodyTemplate:
      'We could not confirm your order, so your items from {{sellerName}} were cancelled.\n\n{{itemsText}}\n\n{{moneyText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.digital_payment',
    caseLabel: 'Digital items, payment not completed',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: payment not completed',
    bodyTemplate:
      'We could not charge your card for your digital items from {{sellerName}}, so they were cancelled. You were not charged.\n\n{{itemsText}}\n\nYou can buy them again with another card.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled.digital',
    caseLabel: 'Digital items cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: digital items from {{sellerName}} cancelled',
    bodyTemplate:
      'Your digital items from {{sellerName}} were cancelled. You were not charged.\n\n{{itemsText}}\n\n{{buyerLink}}\n',
  },
  // plan/51 DG4: a card refund of digital items (unused ones, or a case the buyer won).
  {
    eventKey: 'buyer.payment_refunded.digital',
    caseLabel: 'Digital items',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your card for digital items from {{sellerName}}. Those items can no longer be downloaded or shown. Your bank may need a few days to show the refund.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_refunded.digital',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate:
      'Refund of {{amountFormatted}} issued for digital items in order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refunded.digital',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate: 'We refunded {{amountFormatted}} for digital items from {{sellerName}}.',
  },
];

export const NOTIFICATION_CASE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  DEFAULT_NOTIFICATION_TEMPLATES.filter((t) => t.caseLabel).map((t) => [t.eventKey, t.caseLabel!]),
);

export interface NotificationTemplateEventOption {
  parentEventKey: string;
  eventKey: string;
  caseLabel: string | null;
}

/** Unique selectable event keys grouped under their parent catalog key for Admin CMS. */
export function getNotificationTemplateEventOptions(): NotificationTemplateEventOption[] {
  const seen = new Set<string>();
  const out: NotificationTemplateEventOption[] = [];
  for (const tpl of DEFAULT_NOTIFICATION_TEMPLATES) {
    if (seen.has(tpl.eventKey)) continue;
    seen.add(tpl.eventKey);
    out.push({
      parentEventKey: parentEventKey(tpl.eventKey),
      eventKey: tpl.eventKey,
      caseLabel: tpl.caseLabel ?? null,
    });
  }
  return out;
}
