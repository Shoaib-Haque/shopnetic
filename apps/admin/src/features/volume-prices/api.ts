import type {
  PauseResumeVolumePriceInput,
  VolumePriceListQuery,
  VolumePriceListResponse,
  VolumePriceView,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** C5: admin sees every seller's volume prices and can pause any (plan/34 CP-D39, VP7). */
export function listAdminVolumePrices(query: Partial<VolumePriceListQuery> = {}) {
  const params = new URLSearchParams();
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.limit) params.set('limit', String(query.limit));
  if (query.status) params.set('status', query.status);
  if (query.sellerId) params.set('sellerId', query.sellerId);
  if (query.q) params.set('q', query.q);
  const qs = params.toString();
  return adminApi<VolumePriceListResponse>(`/volume-prices${qs ? `?${qs}` : ''}`, { raw: true });
}

export function pauseAdminVolumePrice(id: string, input: PauseResumeVolumePriceInput = {}) {
  return adminApi<VolumePriceView>(`/volume-prices/${id}/pause`, { method: 'POST', body: input });
}

export function resumeAdminVolumePrice(id: string, input: PauseResumeVolumePriceInput = {}) {
  return adminApi<VolumePriceView>(`/volume-prices/${id}/resume`, { method: 'POST', body: input });
}
