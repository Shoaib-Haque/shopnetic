import type {
  BogoDealListQuery,
  BogoDealListResponse,
  BogoDealView,
  BogoProductOption,
  PauseResumeBogoDealInput,
  SellerCreateBogoDealInput,
  UpdateBogoDealInput,
} from '@shopnetic/contracts';

export class SellerBogoDealError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly field?: string,
  ) {
    super(detail ?? code);
    this.name = 'SellerBogoDealError';
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/seller/bogo-deals${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: unknown;
    error?: { code?: string; detail?: string; field?: string };
  };
  if (!res.ok) {
    throw new SellerBogoDealError(
      res.status,
      body.error?.code ?? 'INTERNAL_ERROR',
      body.error?.detail,
      body.error?.field,
    );
  }
  return body as T;
}

export function listSellerBogoDeals(query: Partial<BogoDealListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return req<BogoDealListResponse>(qs ? `?${qs}` : '');
}

export async function listSellerBogoProductOptions(q: string): Promise<BogoProductOption[]> {
  const params = new URLSearchParams({ limit: '20' });
  if (q) params.set('q', q);
  return (await req<{ data: BogoProductOption[] }>(`/product-options?${params.toString()}`)).data;
}

export async function createSellerBogoDeal(
  input: SellerCreateBogoDealInput,
): Promise<BogoDealView> {
  return (await req<{ data: BogoDealView }>('', { method: 'POST', body: JSON.stringify(input) }))
    .data;
}

export async function updateSellerBogoDeal(
  id: string,
  input: UpdateBogoDealInput,
): Promise<BogoDealView> {
  return (
    await req<{ data: BogoDealView }>(`/${id}`, { method: 'PUT', body: JSON.stringify(input) })
  ).data;
}

export async function pauseSellerBogoDeal(
  id: string,
  input: PauseResumeBogoDealInput = {},
): Promise<BogoDealView> {
  return (
    await req<{ data: BogoDealView }>(`/${id}/pause`, {
      method: 'POST',
      body: JSON.stringify(input),
    })
  ).data;
}

export async function resumeSellerBogoDeal(
  id: string,
  input: PauseResumeBogoDealInput = {},
): Promise<BogoDealView> {
  return (
    await req<{ data: BogoDealView }>(`/${id}/resume`, {
      method: 'POST',
      body: JSON.stringify(input),
    })
  ).data;
}
