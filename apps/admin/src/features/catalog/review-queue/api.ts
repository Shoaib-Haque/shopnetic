'use client';

import type {
  ProductShadowDraftDto,
  ReviewShadowDraftRequest,
  ShadowDraftDiffResponse,
  ShadowDraftOwnerType,
  ShadowDraftStatus,
} from '@shopnetic/contracts';
import { adminApi, AdminApiError } from '@/features/admin-api/client';

export { AdminApiError };

export interface ShadowDraftListPage {
  items: ProductShadowDraftDto[];
  nextCursor: string | null;
  totalCount?: number | undefined;
  totalPending?: number | undefined;
}

export function listShadowDrafts(opts: {
  status?: ShadowDraftStatus | 'all';
  ownerType?: ShadowDraftOwnerType | 'all';
  search?: string;
  cursor?: string;
  limit?: number;
}): Promise<ShadowDraftListPage> {
  const params = new URLSearchParams();
  if (opts.status && opts.status !== 'all') params.set('status', opts.status);
  if (opts.ownerType && opts.ownerType !== 'all') params.set('ownerType', opts.ownerType);
  if (opts.search?.trim()) params.set('search', opts.search.trim());
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return adminApi<{
    data: ProductShadowDraftDto[];
    meta: { nextCursor?: string | null; totalCount?: number; totalPending?: number };
  }>(`/catalog/shadow-drafts${qs ? `?${qs}` : ''}`, { raw: true }).then((res) => ({
    items: res.data,
    nextCursor: res.meta.nextCursor ?? null,
    ...(res.meta.totalCount !== undefined ? { totalCount: res.meta.totalCount } : {}),
    ...(res.meta.totalPending !== undefined ? { totalPending: res.meta.totalPending } : {}),
  }));
}

export function getPendingDraftCount(): Promise<number> {
  return adminApi<{ count: number }>('/catalog/shadow-drafts/count').then((res) => res.count);
}

export function getShadowDraft(id: string): Promise<ProductShadowDraftDto> {
  return adminApi<ProductShadowDraftDto>(`/catalog/shadow-drafts/${id}`);
}

export function getShadowDraftDiff(draftId: string): Promise<ShadowDraftDiffResponse> {
  return adminApi<ShadowDraftDiffResponse>(`/catalog/shadow-drafts/${draftId}/diff`);
}

export function reviewShadowDraft(
  draftId: string,
  request: ReviewShadowDraftRequest,
): Promise<ProductShadowDraftDto> {
  return adminApi<ProductShadowDraftDto>(`/catalog/shadow-drafts/${draftId}/review`, {
    method: 'POST',
    body: request,
  });
}
