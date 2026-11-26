import { z } from 'zod';

export const NOTIFICATION_TYPES = [
  'seller.order_new',
  'seller.order_cancelled',
  'seller.parcel_returning',
  'seller.payment_declined',
  'seller.ship_by_reminder',
  'seller.hold_expiring',
  'seller.escrow_released',
  'buyer.order_confirmed',
  'buyer.parcel_picked_up',
  'buyer.parcel_delivered',
  'buyer.attempt_failed',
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

export const notificationCategorySchema = z.enum(['transactional', 'marketing']);
export type NotificationCategory = z.infer<typeof notificationCategorySchema>;

export interface NotificationEventDefinition {
  eventKey: string;
  category: NotificationCategory;
  defaultChannels: readonly NotificationChannelType[];
  digestEligible: boolean;
  label: string;
}

export const NOTIFICATION_EVENT_CATALOG: readonly NotificationEventDefinition[] = [
  {
    eventKey: 'order.placed',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'Order placed',
  },
  {
    eventKey: 'suborder.shipped',
    category: 'transactional',
    defaultChannels: ['in_app', 'push', 'email'],
    digestEligible: false,
    label: 'Parcel shipped',
  },
  {
    eventKey: 'suborder.delivered',
    category: 'transactional',
    defaultChannels: ['in_app', 'push', 'email'],
    digestEligible: false,
    label: 'Parcel delivered',
  },
  {
    eventKey: 'suborder.cancelled',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'Order cancelled',
  },
  {
    eventKey: 'refund.issued',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'Refund issued',
  },
  {
    eventKey: 'suborder.new',
    category: 'transactional',
    defaultChannels: ['in_app', 'push', 'email'],
    digestEligible: false,
    label: 'New seller order',
  },
  {
    eventKey: 'payout.sent',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'Payout sent',
  },
  {
    eventKey: 'inventory.low_stock',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: true,
    label: 'Low stock alert',
  },
  {
    eventKey: 'listing.moderation_result',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'Listing moderation result',
  },
  {
    eventKey: 'dispute.opened',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'A-to-Z dispute opened',
  },
  {
    eventKey: 'dispute.resolved',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'A-to-Z dispute resolved',
  },
  {
    eventKey: 'report.new',
    category: 'transactional',
    defaultChannels: ['in_app', 'email'],
    digestEligible: false,
    label: 'New moderation report',
  },
  {
    eventKey: 'price_drop',
    category: 'marketing',
    defaultChannels: ['in_app', 'push', 'email'],
    digestEligible: false,
    label: 'Wishlist price drop',
  },
  {
    eventKey: 'back_in_stock',
    category: 'marketing',
    defaultChannels: ['in_app', 'push', 'email'],
    digestEligible: false,
    label: 'Back in stock',
  },
  {
    eventKey: 'campaign.promo',
    category: 'marketing',
    defaultChannels: ['email', 'push'],
    digestEligible: false,
    label: 'Promotions & campaigns',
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

export const pushSubscriptionInputSchema = z.object({
  endpoint: z
    .string()
    .url()
    .max(2048)
    .refine((u) => u.startsWith('https://') || u.startsWith('http://'), {
      message: 'Push endpoint must use http or https',
    }),
  keys: z.object({
    p256dh: z.string().min(1).max(512),
    auth: z.string().min(1).max(256),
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
