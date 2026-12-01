import type {
  AdminCreateBogoDealInput,
  BogoDealListQuery,
  BogoDealListResponse,
  BogoDealView,
  BogoProductOption,
  PauseResumeBogoDealInput,
  UpdateBogoDealInput,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

export function listAdminBogoDeals(query: Partial<BogoDealListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.ownerType) params.set('ownerType', query.ownerType);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return adminApi<BogoDealListResponse>(`/bogo-deals${qs ? `?${qs}` : ''}`, { raw: true });
}

export function listAdminBogoProductOptions(sellerId: string, q: string) {
  const params = new URLSearchParams({ sellerId, limit: '20' });
  if (q) params.set('q', q);
  return adminApi<BogoProductOption[]>(`/bogo-deals/product-options?${params.toString()}`);
}

export function createAdminBogoDeal(input: AdminCreateBogoDealInput) {
  return adminApi<BogoDealView>('/bogo-deals', { method: 'POST', body: input });
}

export function updateAdminBogoDeal(id: string, input: UpdateBogoDealInput) {
  return adminApi<BogoDealView>(`/bogo-deals/${id}`, { method: 'PUT', body: input });
}

export function pauseAdminBogoDeal(id: string, input: PauseResumeBogoDealInput = {}) {
  return adminApi<BogoDealView>(`/bogo-deals/${id}/pause`, { method: 'POST', body: input });
}

export function resumeAdminBogoDeal(id: string, input: PauseResumeBogoDealInput = {}) {
  return adminApi<BogoDealView>(`/bogo-deals/${id}/resume`, { method: 'POST', body: input });
}
