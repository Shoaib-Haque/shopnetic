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

export const realtimeNotificationPushSchema = z.object({
  accountId: z.string().uuid(),
  audience: z.enum(['buyer', 'seller']),
  notification: notificationItemSchema,
  unreadCount: z.number().int().nonnegative(),
});
export type RealtimeNotificationPush = z.infer<typeof realtimeNotificationPushSchema>;

export function formatBadgeCount(count: number): string {
  if (count <= 0) return '0';
  return count > 99 ? '99+' : String(count);
}
