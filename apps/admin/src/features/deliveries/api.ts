import {
  deliveryListResponseSchema,
  deliveryParcelSchema,
  myCashSchema,
  type AttemptFailedRequest,
  type DeliverRequest,
  type DeliveryPage,
  type DeliveryParcel,
  type DeliveryView,
  type MyCash,
} from '@shopnetic/contracts';
import { AdminApiError, deliveryApi } from '@/features/admin-api/client';

/** A body that is not what the contract says is an error, never shown. */
function parcel(body: unknown): DeliveryParcel {
  const parsed = deliveryParcelSchema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchParcels(view: DeliveryView, cursor?: string): Promise<DeliveryPage> {
  const search = new URLSearchParams({ view, ...(cursor ? { cursor } : {}) });
  const parsed = deliveryListResponseSchema.safeParse(
    await deliveryApi<unknown>(`/parcels?${search}`, { raw: true }),
  );
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return { data: parsed.data.data, ...parsed.data.meta };
}

export async function fetchParcel(id: string): Promise<DeliveryParcel> {
  return parcel(await deliveryApi<unknown>(`/parcels/${id}`));
}

export async function takeParcel(id: string): Promise<DeliveryParcel> {
  return parcel(await deliveryApi<unknown>(`/parcels/${id}/take`, { method: 'POST' }));
}

export async function releaseParcel(id: string): Promise<void> {
  await deliveryApi<unknown>(`/parcels/${id}/release`, { method: 'POST' });
}

export async function pickUpParcel(id: string, parcelCode: string): Promise<DeliveryParcel> {
  return parcel(
    await deliveryApi<unknown>(`/parcels/${id}/pickup`, { method: 'POST', body: { parcelCode } }),
  );
}

export async function recordFailedAttempt(
  id: string,
  body: AttemptFailedRequest,
): Promise<DeliveryParcel> {
  return parcel(
    await deliveryApi<unknown>(`/parcels/${id}/attempt-failed`, { method: 'POST', body }),
  );
}

export async function deliverParcel(id: string, body: DeliverRequest): Promise<void> {
  await deliveryApi<unknown>(`/parcels/${id}/deliver`, { method: 'POST', body });
}

export async function fetchMyCash(): Promise<MyCash> {
  const parsed = myCashSchema.safeParse(await deliveryApi<unknown>('/cash'));
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}
