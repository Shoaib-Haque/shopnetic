import type {
  CreateVolumePriceInput,
  PauseResumeVolumePriceInput,
  UpdateVolumePriceInput,
  VolumePriceListQuery,
  VolumePriceListResponse,
  VolumePriceView,
  VolumeProductOption,
} from '@shopnetic/contracts';

/** C5 seller volume prices through the seller BFF (plan/34 VP7). */
export class SellerVolumePriceError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly field?: string,
  ) {
    super(detail ?? code);
    this.name = 'SellerVolumePriceError';
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/seller/volume-prices${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: unknown;
    error?: { code?: string; detail?: string; field?: string };
  };
  if (!res.ok) {
    throw new SellerVolumePriceError(
      res.status,
      body.error?.code ?? 'INTERNAL_ERROR',
      body.error?.detail,
      body.error?.field,
    );
  }
  return body as T;
}

type One = { data: VolumePriceView };

export function listSellerVolumePrices(query: Partial<VolumePriceListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return req<VolumePriceListResponse>(qs ? `?${qs}` : '');
}

export async function listSellerVolumeProductOptions(q: string): Promise<VolumeProductOption[]> {
  const params = new URLSearchParams({ limit: '20' });
  if (q) params.set('q', q);
  return (await req<{ data: VolumeProductOption[] }>(`/product-options?${params.toString()}`)).data;
}

export async function createSellerVolumePrice(input: CreateVolumePriceInput) {
  return (await req<One>('', { method: 'POST', body: JSON.stringify(input) })).data;
}

export async function updateSellerVolumePrice(id: string, input: UpdateVolumePriceInput) {
  return (await req<One>(`/${id}`, { method: 'PUT', body: JSON.stringify(input) })).data;
}

export async function pauseSellerVolumePrice(id: string, input: PauseResumeVolumePriceInput = {}) {
  return (await req<One>(`/${id}/pause`, { method: 'POST', body: JSON.stringify(input) })).data;
}

export async function resumeSellerVolumePrice(id: string, input: PauseResumeVolumePriceInput = {}) {
  return (await req<One>(`/${id}/resume`, { method: 'POST', body: JSON.stringify(input) })).data;
}

export async function deleteSellerVolumePrice(id: string) {
  return (await req<One>(`/${id}`, { method: 'DELETE' })).data;
}

export async function restoreSellerVolumePrice(id: string) {
  return (await req<One>(`/${id}/restore`, { method: 'POST', body: '{}' })).data;
}
