import { z } from 'zod';

export const NOTIFICATION_TYPES = [
  'seller.order_new',
  'seller.order_cancelled',
  'seller.parcel_returning',
  'seller.payment_declined',
  'seller.ship_by_reminder',
  'seller.hold_expiring',
  'seller.escrow_released',
  'seller.dispute_opened',
  'buyer.order_confirmed',
  'buyer.parcel_picked_up',
  'buyer.parcel_delivered',
  'buyer.attempt_failed',
  'buyer.parcel_stopped',
  'buyer.order_cancelled',
  'buyer.payment_refunded',
  'buyer.payment_refund_failed',
  'buyer.payment_declined',
] as const;

export const notificationTypeSchema = z.enum(NOTIFICATION_TYPES);
export type NotificationType = z.infer<typeof notificationTypeSchema>;

export const notificationPayloadSchema = z.object({
  orderId: z.string().uuid(),
  subOrderId: z.string().uuid().optional(),
  orderNumber: z.string().min(1),
  sellerName: z.string().optional(),
  reason: z.string().optional(),
  kind: z.enum(['tomorrow', 'today']).optional(),
  amountMinor: z.number().int().optional(),
  currency: z.string().length(3).optional(),
  tryNo: z.number().int().positive().optional(),
  isLastTry: z.boolean().optional(),
  attemptNo: z.number().int().positive().optional(),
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

export const notificationListQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().uuid().optional(),
  unreadOnly: z
    .union([z.literal('true'), z.literal('false'), z.boolean()])
    .transform((v) => v === true || v === 'true')
    .optional(),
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
export const REALTIME_ADMIN_QUEUES = ['disputes', 'reports'] as const;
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
    event: z.enum(['order.updated', 'refund.updated', 'price.dropped', 'notification.new']),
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

export const notificationAudienceSchema = z.enum(['buyer', 'seller']);
export type NotificationAudience = z.infer<typeof notificationAudienceSchema>;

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
  recipientEmail: z.string().email().optional(),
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
  channel: NotificationChannelType;
  locale: string;
  subject: string | null;
  bodyTemplate: string;
}

export const DEFAULT_NOTIFICATION_TEMPLATES: readonly DefaultNotificationTemplateSeed[] = [
  {
    eventKey: 'seller.order_new',
    channel: 'email',
    locale: 'en',
    subject: 'New order {{orderNumber}}',
    bodyTemplate: '{{intro}}\n\n{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_new',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'New parcel order {{orderNumber}} received.',
  },
  {
    eventKey: 'buyer.order_confirmed',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} confirmed by {{sellerName}}',
    bodyTemplate:
      '{{sellerName}} confirmed your order and is getting it ready.\n\n{{itemsText}}\n\n{{cardParagraph}}{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_confirmed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} confirmed by {{sellerName}}.',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate:
      'Your parcel from {{sellerName}} is on its way.\n\n{{itemsText}}\n\n{{deliveryCodeNote}}{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is on its way.',
  },
  {
    eventKey: 'buyer.parcel_picked_up',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} is on its way',
    bodyTemplate: 'Your parcel from {{sellerName}} is on its way.',
  },
  {
    eventKey: 'buyer.attempt_failed',
    channel: 'email',
    locale: 'en',
    subject: '{{attemptSubject}}',
    bodyTemplate:
      'We could not deliver your parcel from {{sellerName}} because {{whyReason}}.\n\n{{nextStepText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.attempt_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Delivery attempt #{{attemptNo}} failed for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.parcel_returning',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} is coming back',
    bodyTemplate:
      '{{returningReasonText}}\n\n{{itemsText}}\n\nWhen you have it, mark it as received back.\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.parcel_returning',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Parcel for order {{orderNumber}} is coming back.',
  },
  {
    eventKey: 'buyer.parcel_stopped',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} stopped',
    bodyTemplate:
      'We stopped the delivery of your parcel from {{sellerName}}. It goes back to the seller.\n\n{{itemsText}}\n\n{{refundText}}\n\n{{buyerLink}}\n',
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
  {
    eventKey: 'buyer.order_cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}}: parcel from {{sellerName}} cancelled',
    bodyTemplate: '{{cancelIntro}}\n\n{{itemsText}}\n\n{{moneyText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.order_cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} from {{sellerName}} was cancelled.',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'email',
    locale: 'en',
    subject: 'Order {{orderNumber}} was cancelled',
    bodyTemplate:
      '{{cancelIntro}}\n\n{{reasonBlock}}{{itemsText}}\n\n{{restockBlock}}{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Order {{orderNumber}} was cancelled.',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'email',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate:
      'We refunded {{amountFormatted}} to your card for your parcel from {{sellerName}}. Your bank may need a few days to show it.\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_refunded',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund of {{amountFormatted}} issued for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_refund_failed',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Refund failed for order {{orderNumber}}.',
  },
  {
    eventKey: 'buyer.payment_declined',
    channel: 'email',
    locale: 'en',
    subject: 'Payment problem with order {{orderNumber}}',
    bodyTemplate:
      'We could not charge {{amountFormatted}} to your card for your parcel from {{sellerName}}. You were not charged and the parcel was not sent.\n\n{{nextText}}\n\n{{buyerLink}}\n',
  },
  {
    eventKey: 'buyer.payment_declined',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.payment_declined',
    channel: 'email',
    locale: 'en',
    subject: 'Payment declined for order {{orderNumber}}',
    bodyTemplate: '{{declinedIntro}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.payment_declined',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Buyer payment declined for order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.ship_by_reminder',
    channel: 'email',
    locale: 'en',
    subject: '{{reminderSubject}}',
    bodyTemplate: '{{reminderIntro}}\n\n{{shipByBlock}}{{itemsText}}\n\n{{sellerLink}}\n',
  },
  {
    eventKey: 'seller.ship_by_reminder',
    channel: 'in_app',
    locale: 'en',
    subject: null,
    bodyTemplate: 'Ship-by reminder for order {{orderNumber}}.',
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
    eventKey: 'buyer.payment_refunded',
    channel: 'push',
    locale: 'en',
    subject: 'Refund for order {{orderNumber}}',
    bodyTemplate: 'We refunded {{amountFormatted}} for your parcel from {{sellerName}}.',
  },
  {
    eventKey: 'seller.order_new',
    channel: 'push',
    locale: 'en',
    subject: 'New order {{orderNumber}}',
    bodyTemplate: 'You received a new parcel order {{orderNumber}}.',
  },
  {
    eventKey: 'seller.order_cancelled',
    channel: 'push',
    locale: 'en',
    subject: 'Order {{orderNumber}} was cancelled',
    bodyTemplate: 'Order {{orderNumber}} was cancelled.',
  },
];
