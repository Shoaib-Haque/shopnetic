'use client';

import {
  adminSellerHealthDetailSchema,
  shopPolicyResponseSchema,
  type ShopPolicy,
  type AdminCatalogHealthResponse,
  type CatalogHealthSummary,
  type KycDocument,
  type KycDocumentStatus,
  type KycQueueItem,
  type KycReviewRequest,
  type AdminSellerHealthDetail,
  type SellerStatus,
  type SellerWithShop,
  type UpdateSellerStatusRequest,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

export interface SellerListPage {
  sellers: SellerWithShop[];
  nextCursor: string | undefined;
}

/**
 * Cursor-paginated seller list from the BFF proxy (`/api/admin/sellers`).
 */
export function listSellersPage(
  opts: {
    status?: SellerStatus | undefined;
    cursor?: string | undefined;
    limit?: number | undefined;
    q?: string | undefined;
  } = {},
): Promise<SellerListPage> {
  const params = new URLSearchParams();
  if (opts.status) params.set('status', opts.status);
  if (opts.cursor) params.set('cursor', opts.cursor);
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.q) params.set('q', opts.q);
  const qs = params.toString();
  return adminApi<{ data: SellerWithShop[]; meta: { nextCursor?: string } }>(
    `/sellers${qs ? `?${qs}` : ''}`,
    {
      raw: true,
    },
  ).then((r) => ({ sellers: r.data, nextCursor: r.meta.nextCursor }));
}

/**
 * Fetch a single seller with shop and resolved account email by id.
 */
export function getSeller(id: string): Promise<SellerWithShop> {
  return adminApi<SellerWithShop>(`/sellers/${id}`, { priority: 'high' });
}

/**
 * Moderate seller status with expectedUpdatedAt for OCC.
 */
export function updateSellerStatus(
  id: string,
  body: UpdateSellerStatusRequest,
): Promise<SellerWithShop> {
  return adminApi<SellerWithShop>(`/sellers/${id}/status`, {
    method: 'PATCH',
    body,
  });
}

/** plan/53 SD0: the seller's account health (nightly metrics). */
/** SD1: the health plus the open ladder case (plan/53). */
export async function getSellerAccountHealth(sellerId: string): Promise<AdminSellerHealthDetail> {
  const raw = await adminApi<unknown>(`/sellers/${encodeURIComponent(sellerId)}/health`);
  const parsed = adminSellerHealthDetailSchema.safeParse(raw);
  if (!parsed.success) throw new AdminApiError('INVALID_RESPONSE', 0);
  return parsed.data;
}

export function getSellerCatalogHealth(sellerId: string): Promise<CatalogHealthSummary> {
  return adminApi<AdminCatalogHealthResponse>(
    `/analytics/catalog-health?sellerId=${encodeURIComponent(sellerId)}`,
  ).then((res) => {
    const item = res.sellers?.[0]?.health;
    if (!item) throw new Error('Catalog health not found');
    return item;
  });
}

export function getPlatformCatalogHealth(query?: {
  cursor?: string;
  limit?: number;
}): Promise<AdminCatalogHealthResponse> {
  const params = new URLSearchParams();
  if (query?.cursor) params.set('cursor', query.cursor);
  if (query?.limit) params.set('limit', String(query.limit));
  const qs = params.toString();
  return adminApi<AdminCatalogHealthResponse>(`/analytics/catalog-health${qs ? `?${qs}` : ''}`);
}

export interface KycQueuePage {
  items: KycQueueItem[];
  total?: number | undefined;
  nextCursor?: string | undefined;
}

export function listKycQueue(opts?: {
  status?: KycDocumentStatus | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
}): Promise<KycQueuePage> {
  const params = new URLSearchParams();
  if (opts?.status) params.set('status', opts.status);
  if (opts?.cursor) params.set('cursor', opts.cursor);
  if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
  const qs = params.toString();
  return adminApi<{ data: KycQueueItem[]; meta: { total?: number; nextCursor?: string } }>(
    `/kyc/queue${qs ? `?${qs}` : ''}`,
    { raw: true },
  ).then((r) => ({
    items: r.data,
    ...(r.meta.total !== undefined ? { total: r.meta.total } : {}),
    ...(r.meta.nextCursor ? { nextCursor: r.meta.nextCursor } : {}),
  }));
}

export function reviewKycDocument(
  documentId: string,
  body: KycReviewRequest,
): Promise<KycDocument> {
  return adminApi<KycDocument>(`/kyc/documents/${documentId}/review`, {
    method: 'POST',
    body,
  });
}

export function getKycDocumentViewUrl(documentId: string): Promise<{ viewUrl: string }> {
  return adminApi<{ viewUrl: string }>(`/kyc/documents/${documentId}/view-url`);
}

/** plan/53 SD2 (SD-T20, SD-T23): the seller's shop policy in force; null when none saved. */
export async function getSellerShopPolicy(sellerId: string): Promise<ShopPolicy | null> {
  const raw = await adminApi<unknown>(`/sellers/${encodeURIComponent(sellerId)}/policy`);
  const parsed = shopPolicyResponseSchema.safeParse(raw);
  if (!parsed.success) throw new AdminApiError('INVALID_RESPONSE', 0);
  return parsed.data.policy;
}

/** Hide (with a reason) or show again the seller's policy text. */
export async function setSellerShopPolicyText(
  sellerId: string,
  hide: boolean,
  body: { expectedVersion: number; reason?: string },
): Promise<ShopPolicy | null> {
  const raw = await adminApi<unknown>(
    `/sellers/${encodeURIComponent(sellerId)}/policy/${hide ? 'hide' : 'show'}`,
    { method: 'POST', body },
  );
  const parsed = shopPolicyResponseSchema.safeParse(raw);
  if (!parsed.success) throw new AdminApiError('INVALID_RESPONSE', 0);
  return parsed.data.policy;
}
