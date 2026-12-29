'use client';

import type {
  AcceptCoFundedCouponInput,
  CouponListQuery,
  CouponListResponse,
  CouponView,
  PauseResumeCouponInput,
  SellerCreateCouponInput,
  UpdateCouponInput,
} from '@shopnetic/contracts';

export class SellerCouponError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly detail?: string,
    readonly field?: string,
  ) {
    super(code);
    this.name = 'SellerCouponError';
  }
}

async function requestSellerCoupon<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/seller/coupons${path}`, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    },
    cache: 'no-store',
  });
  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (
      payload as {
        error?: { code?: string; detail?: string; field?: string; extra?: { field?: string } };
      } | null
    )?.error;
    throw new SellerCouponError(
      err?.code ?? 'INTERNAL',
      res.status,
      err?.detail,
      err?.field ?? err?.extra?.field,
    );
  }
  return payload as T;
}

export function listSellerCoupons(
  query: Partial<CouponListQuery> = {},
): Promise<CouponListResponse> {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return requestSellerCoupon<CouponListResponse>(qs ? `?${qs}` : '');
}

export function listSellerCoFundedCoupons(
  query: Partial<CouponListQuery> = {},
): Promise<CouponListResponse> {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const qs = params.toString();
  return requestSellerCoupon<CouponListResponse>(`/co-funded${qs ? `?${qs}` : ''}`);
}

export async function createSellerCoupon(input: SellerCreateCouponInput): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>('', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function updateSellerCoupon(
  id: string,
  input: UpdateCouponInput,
): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>(`/${id}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function pauseSellerCoupon(
  id: string,
  input: PauseResumeCouponInput = {},
): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>(`/${id}/pause`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function resumeSellerCoupon(
  id: string,
  input: PauseResumeCouponInput = {},
): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>(`/${id}/resume`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function acceptCoFundedCoupon(
  id: string,
  input: AcceptCoFundedCouponInput,
): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>(`/co-funded/${id}/accept`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return res.data;
}

export async function stopCoFundedCoupon(id: string): Promise<CouponView> {
  const res = await requestSellerCoupon<{ data: CouponView }>(`/co-funded/${id}/stop`, {
    method: 'POST',
  });
  return res.data;
}
