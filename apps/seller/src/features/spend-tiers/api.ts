import type {
  PauseResumeSpendTierInput,
  SellerCreateSpendTierInput,
  SpendTierListQuery,
  SpendTierListResponse,
  SpendTierView,
  UpdateSpendTierInput,
} from '@shopnetic/contracts';

export class SellerSpendTierError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly field?: string,
  ) {
    super(detail ?? code);
    this.name = 'SellerSpendTierError';
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/seller/spend-tiers${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as {
    data?: T;
    error?: { code?: string; detail?: string; field?: string };
  };
  if (!res.ok) {
    throw new SellerSpendTierError(
      res.status,
      body.error?.code ?? 'INTERNAL_ERROR',
      body.error?.detail,
      body.error?.field,
    );
  }
  return body as T;
}

export function listSellerSpendTiers(query: Partial<SpendTierListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return req<SpendTierListResponse>(qs ? `?${qs}` : '');
}

export async function createSellerSpendTier(
  input: SellerCreateSpendTierInput,
): Promise<SpendTierView> {
  const res = await req<{ data: SpendTierView }>('', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function updateSellerSpendTier(
  id: string,
  input: UpdateSpendTierInput,
): Promise<SpendTierView> {
  const res = await req<{ data: SpendTierView }>(`/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function pauseSellerSpendTier(
  id: string,
  input: PauseResumeSpendTierInput = {},
): Promise<SpendTierView> {
  const res = await req<{ data: SpendTierView }>(`/${id}/pause`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function resumeSellerSpendTier(
  id: string,
  input: PauseResumeSpendTierInput = {},
): Promise<SpendTierView> {
  const res = await req<{ data: SpendTierView }>(`/${id}/resume`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}
