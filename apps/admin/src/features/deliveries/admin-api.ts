import {
  adminParcelListResponseSchema,
  adminParcelSchema,
  deliveryStaffSchema,
  type AdminParcel,
  type AdminParcelPage,
  type AdminParcelView,
  type DeliveryStaff,
  type ReassignRequest,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** A body that is not what the contract says is an error, never shown. */
function checked<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchAllParcels(
  view: AdminParcelView,
  cursor?: string,
): Promise<AdminParcelPage> {
  const search = new URLSearchParams({ view, ...(cursor ? { cursor } : {}) });
  const { data, meta } = checked(
    adminParcelListResponseSchema,
    await adminApi<unknown>(`/deliveries?${search}`, { raw: true }),
  );
  return { data, nextCursor: meta.nextCursor, counts: meta.counts };
}

export async function fetchAdminParcel(id: string): Promise<AdminParcel> {
  return checked(adminParcelSchema, await adminApi<unknown>(`/deliveries/${id}`));
}

export async function fetchDeliveryStaff(): Promise<DeliveryStaff[]> {
  return checked(z.array(deliveryStaffSchema), await adminApi<unknown>('/deliveries/staff'));
}

export async function reassignParcel(id: string, body: ReassignRequest): Promise<AdminParcel> {
  return checked(
    adminParcelSchema,
    await adminApi<unknown>(`/deliveries/${id}/reassign`, { method: 'POST', body }),
  );
}

export async function checkFlag(id: string): Promise<AdminParcel> {
  return checked(
    adminParcelSchema,
    await adminApi<unknown>(`/deliveries/${id}/flag-check`, { method: 'POST' }),
  );
}

export async function retryRefund(id: string): Promise<AdminParcel> {
  return checked(
    adminParcelSchema,
    await adminApi<unknown>(`/deliveries/${id}/refund`, { method: 'POST' }),
  );
}
