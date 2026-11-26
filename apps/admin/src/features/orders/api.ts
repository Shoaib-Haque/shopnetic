import { z } from 'zod';
import {
  adminOrderDetailSchema,
  adminOrderListResponseSchema,
  type AdminCancelRequest,
  type AdminOrderDetail,
  type AdminOrderPage,
  type OrderStatus,
  type SendBackRequest,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** A body that is not what the contract says is an error, never shown. */
function checked<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchOrders(filter: {
  q: string;
  status: OrderStatus | null;
  cursor?: string;
}): Promise<AdminOrderPage> {
  const search = new URLSearchParams();
  if (filter.q) search.set('q', filter.q);
  if (filter.status) search.set('status', filter.status);
  if (filter.cursor) search.set('cursor', filter.cursor);
  const { data, meta } = checked(
    adminOrderListResponseSchema,
    await adminApi<unknown>(`/orders?${search}`, { raw: true }),
  );
  return { data, nextCursor: meta.nextCursor };
}

export async function fetchOrder(id: string): Promise<AdminOrderDetail> {
  return checked(adminOrderDetailSchema, await adminApi<unknown>(`/orders/${id}`));
}

export async function cancelParcel(
  id: string,
  body: AdminCancelRequest,
): Promise<AdminOrderDetail> {
  return checked(
    adminOrderDetailSchema,
    await adminApi<unknown>(`/orders/parcels/${id}/cancel`, { method: 'POST', body }),
  );
}

export async function sendBackParcel(id: string, body: SendBackRequest): Promise<AdminOrderDetail> {
  return checked(
    adminOrderDetailSchema,
    await adminApi<unknown>(`/orders/parcels/${id}/send-back`, { method: 'POST', body }),
  );
}
