import {
  deliveryListResponseSchema,
  deliveryParcelSchema,
  deliveryReturnPageSchema,
  deliveryReturnSchema,
  myCashSchema,
  type AttemptFailedRequest,
  type AttemptReturnFailedRequest,
  type DeliverRequest,
  type DeliveryPage,
  type DeliveryParcel,
  type DeliveryReturn,
  type DeliveryReturnPage,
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

function parseDeliveryReturn(body: unknown): DeliveryReturn {
  const parsed = deliveryReturnSchema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchDeliveryReturns(
  view: 'pool' | 'mine',
  cursor?: string,
): Promise<DeliveryReturnPage> {
  const search = new URLSearchParams({ view, ...(cursor ? { cursor } : {}) });
  const raw = await deliveryApi<unknown>(`/returns?${search}`, { raw: true });
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const meta =
    obj['meta'] && typeof obj['meta'] === 'object' ? (obj['meta'] as Record<string, unknown>) : {};
  const parsed = deliveryReturnPageSchema.safeParse({
    data: obj['data'],
    nextCursor: meta['nextCursor'] ?? null,
    counts: meta['counts'] ?? { pool: 0, mine: 0 },
  });
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function takeDeliveryReturn(id: string): Promise<DeliveryReturn> {
  return parseDeliveryReturn(await deliveryApi<unknown>(`/returns/${id}/take`, { method: 'POST' }));
}

export async function releaseDeliveryReturn(id: string): Promise<void> {
  await deliveryApi<unknown>(`/returns/${id}/release`, { method: 'POST' });
}

export async function collectDeliveryReturn(
  id: string,
  returnCode: string,
): Promise<DeliveryReturn> {
  return parseDeliveryReturn(
    await deliveryApi<unknown>(`/returns/${id}/collect`, {
      method: 'POST',
      body: { returnCode },
    }),
  );
}

/** plan/47 RT5 (RT-D12): the driver has the rejected items from the seller. */
export async function collectReturnFromSeller(id: string): Promise<DeliveryReturn> {
  return parseDeliveryReturn(
    await deliveryApi<unknown>(`/returns/${id}/collect-from-seller`, { method: 'POST', body: {} }),
  );
}

/** plan/47 RT5 (RT-D12): handed back to the buyer against the buyer's code. */
export async function deliverReturnToBuyer(
  id: string,
  returnCode: string,
): Promise<DeliveryReturn> {
  return parseDeliveryReturn(
    await deliveryApi<unknown>(`/returns/${id}/deliver-to-buyer`, {
      method: 'POST',
      body: { returnCode },
    }),
  );
}

export async function failDeliveryReturnAttempt(
  id: string,
  body: AttemptReturnFailedRequest,
): Promise<DeliveryReturn> {
  return parseDeliveryReturn(
    await deliveryApi<unknown>(`/returns/${id}/attempt-failed`, { method: 'POST', body }),
  );
}

export async function handDeliveryReturnToSeller(id: string): Promise<DeliveryReturn> {
  return parseDeliveryReturn(
    await deliveryApi<unknown>(`/returns/${id}/hand-to-seller`, { method: 'POST' }),
  );
}
