'use client';

import type {
  AdminCreateCouponInput,
  CouponListQuery,
  CouponListResponse,
  CouponView,
  PauseResumeCouponInput,
  UpdateCouponInput,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

export function listAdminCoupons(
  query: Partial<CouponListQuery> = {},
): Promise<CouponListResponse> {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.ownerType) params.set('ownerType', query.ownerType);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return adminApi<CouponListResponse>(`/coupons${qs ? `?${qs}` : ''}`, { raw: true });
}

export function getAdminCoupon(id: string): Promise<CouponView> {
  return adminApi<CouponView>(`/coupons/${id}`, { priority: 'high' });
}

export function createAdminCoupon(input: AdminCreateCouponInput): Promise<CouponView> {
  return adminApi<CouponView>('/coupons', { method: 'POST', body: input });
}

export function updateAdminCoupon(id: string, input: UpdateCouponInput): Promise<CouponView> {
  return adminApi<CouponView>(`/coupons/${id}`, { method: 'PUT', body: input });
}

export function pauseAdminCoupon(
  id: string,
  input: PauseResumeCouponInput = {},
): Promise<CouponView> {
  return adminApi<CouponView>(`/coupons/${id}/pause`, { method: 'POST', body: input });
}

export function resumeAdminCoupon(
  id: string,
  input: PauseResumeCouponInput = {},
): Promise<CouponView> {
  return adminApi<CouponView>(`/coupons/${id}/resume`, { method: 'POST', body: input });
}
