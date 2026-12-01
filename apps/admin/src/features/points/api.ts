import type {
  AdjustPointsInput,
  AdminPointsBuyerView,
  PointsEntriesResponse,
  PointsLiabilityView,
} from '@shopnetic/contracts';
import { adminApi } from '@/features/admin-api/client';

/** C6a admin "Buyer points" (plan/34 LP8). */
export function findPointsBuyer(email: string) {
  return adminApi<AdminPointsBuyerView>(
    `/points/buyers?email=${encodeURIComponent(email.trim().toLowerCase())}`,
  );
}

export function listPointsEntries(accountId: string, cursor?: string) {
  const qs = new URLSearchParams({ limit: '20' });
  if (cursor) qs.set('cursor', cursor);
  return adminApi<PointsEntriesResponse>(`/points/buyers/${accountId}/entries?${qs.toString()}`, {
    raw: true,
  });
}

export function adjustBuyerPoints(accountId: string, input: AdjustPointsInput) {
  return adminApi<AdminPointsBuyerView>(`/points/buyers/${accountId}/adjust`, {
    method: 'POST',
    body: input,
  });
}

export function getPointsLiability() {
  return adminApi<PointsLiabilityView>('/points/liability');
}
