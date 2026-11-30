import type {
  AdminCreateSpendTierInput,
  PauseResumeSpendTierInput,
  SpendTierListQuery,
  SpendTierListResponse,
  SpendTierView,
  UpdateSpendTierInput,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

export function listAdminSpendTiers(query: Partial<SpendTierListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.ownerType) params.set('ownerType', query.ownerType);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return adminApi<SpendTierListResponse>(`/spend-tiers${qs ? `?${qs}` : ''}`, { raw: true });
}

export function getAdminSpendTier(id: string) {
  return adminApi<SpendTierView>(`/spend-tiers/${id}`, { priority: 'high' });
}

export function createAdminSpendTier(input: AdminCreateSpendTierInput) {
  return adminApi<SpendTierView>('/spend-tiers', { method: 'POST', body: input });
}

export function updateAdminSpendTier(id: string, input: UpdateSpendTierInput) {
  return adminApi<SpendTierView>(`/spend-tiers/${id}`, { method: 'PUT', body: input });
}

export function pauseAdminSpendTier(id: string, input: PauseResumeSpendTierInput = {}) {
  return adminApi<SpendTierView>(`/spend-tiers/${id}/pause`, { method: 'POST', body: input });
}

export function resumeAdminSpendTier(id: string, input: PauseResumeSpendTierInput = {}) {
  return adminApi<SpendTierView>(`/spend-tiers/${id}/resume`, { method: 'POST', body: input });
}
