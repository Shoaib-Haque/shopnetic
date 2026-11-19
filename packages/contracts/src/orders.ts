import { z } from 'zod';
import { addressViewSchema } from './address.js';

export const orderStatusSchema = z.enum(['placed']);
export type OrderStatus = z.infer<typeof orderStatusSchema>;

export const subOrderStatusSchema = z.enum(['pending']);
export type SubOrderStatus = z.infer<typeof subOrderStatusSchema>;

export const orderLineViewSchema = z.object({
  id: z.string().uuid(),
  offerId: z.string().uuid(),
  variantId: z.string().uuid(),
  productId: z.string().uuid(),
  title: z.string(),
  mediaKey: z.string().nullable(),
  qty: z.number().int().min(1),
  unitPriceMinor: z.number().int().min(0),
  lineTotalMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
});
export type OrderLineView = z.infer<typeof orderLineViewSchema>;

export const subOrderViewSchema = z.object({
  id: z.string().uuid(),
  sellerId: z.string().uuid(),
  sellerName: z.string(),
  status: subOrderStatusSchema,
  itemsSubtotalMinor: z.number().int().min(0),
  shippingMinor: z.number().int().min(0),
  taxMinor: z.number().int().min(0),
  totalMinor: z.number().int().min(0),
  handlingDays: z.number().int().min(1),
  lines: z.array(orderLineViewSchema),
});
export type SubOrderView = z.infer<typeof subOrderViewSchema>;

export const orderEventViewSchema = z.object({
  id: z.string().uuid(),
  subOrderId: z.string().uuid().nullable(),
  type: z.string(),
  payload: z.record(z.unknown()),
  createdAt: z.string().datetime(),
});
export type OrderEventView = z.infer<typeof orderEventViewSchema>;

export const orderDetailViewSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  currency: z.literal('USD'),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  grandTotalMinor: z.number().int().min(0),
  shippingAddress: addressViewSchema,
  placedAt: z.string().datetime(),
  subOrders: z.array(subOrderViewSchema),
  events: z.array(orderEventViewSchema),
});
export type OrderDetailView = z.infer<typeof orderDetailViewSchema>;

export const orderSummaryViewSchema = z.object({
  id: z.string().uuid(),
  orderNumber: z.string(),
  status: orderStatusSchema,
  currency: z.literal('USD'),
  itemsSubtotalMinor: z.number().int().min(0),
  shippingTotalMinor: z.number().int().min(0),
  taxTotalMinor: z.number().int().min(0),
  grandTotalMinor: z.number().int().min(0),
  itemCount: z.number().int().min(1),
  placedAt: z.string().datetime(),
  sellerNames: z.array(z.string()),
  itemThumbnails: z.array(z.string()),
});
export type OrderSummaryView = z.infer<typeof orderSummaryViewSchema>;

export const ordersListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type OrdersListQuery = z.infer<typeof ordersListQuerySchema>;

export const ordersListResponseSchema = z.object({
  data: z.array(orderSummaryViewSchema),
  meta: z.object({
    nextCursor: z.string().nullable(),
    count: z.number().int(),
  }),
});
export type OrdersListResponse = z.infer<typeof ordersListResponseSchema>;
