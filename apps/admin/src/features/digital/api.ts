'use client';

import {
  adminDigitalSaleDetailSchema,
  adminDigitalSaleSchema,
  digitalFileLinkSchema,
  digitalOfferSchema,
  sellerWithShopSchema,
  type AccessStatus,
  type AdminDigitalSale,
  type AdminDigitalSaleDetail,
  type DigitalFileLink,
  type DigitalOffer,
  type DigitalReviewRequest,
  type DigitalReviewState,
  type SellerWithShop,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { adminApi, AdminApiError } from '@/features/admin-api/client';

export { AdminApiError };

/** A reply we cannot read is a server error for the screen, not a crash. */
function parsed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AdminApiError('MALFORMED', 502);
  return result.data;
}

export interface DigitalOfferPage {
  items: DigitalOffer[];
  nextCursor: string | undefined;
}

export async function listDigitalOffers(opts: {
  review: DigitalReviewState | 'all';
  cursor?: string;
}): Promise<DigitalOfferPage> {
  const q = new URLSearchParams({ review: opts.review, limit: '25' });
  if (opts.cursor) q.set('cursor', opts.cursor);
  const res = await adminApi<{ data: unknown; meta?: { nextCursor?: string | null } }>(
    `/digital/offers?${q.toString()}`,
    { raw: true },
  );
  const items = parsed(z.array(digitalOfferSchema), res.data);
  return { items, nextCursor: res.meta?.nextCursor ?? undefined };
}

export async function getDigitalOffer(offerId: string): Promise<DigitalOffer> {
  return parsed(digitalOfferSchema, await adminApi<unknown>(`/digital/offers/${offerId}`));
}

export async function reviewDigitalOffer(
  offerId: string,
  body: DigitalReviewRequest,
): Promise<DigitalOffer> {
  return parsed(
    digitalOfferSchema,
    await adminApi<unknown>(`/digital/offers/${offerId}/review`, { method: 'POST', body }),
  );
}

export async function openDigitalFile(fileId: string): Promise<DigitalFileLink> {
  return parsed(
    digitalFileLinkSchema,
    await adminApi<unknown>(`/digital/files/${fileId}/link`, { method: 'POST' }),
  );
}

export async function setSellerDigital(
  sellerId: string,
  allowed: boolean,
): Promise<SellerWithShop> {
  return parsed(
    sellerWithShopSchema,
    await adminApi<unknown>(`/digital/sellers/${sellerId}`, { method: 'PUT', body: { allowed } }),
  );
}

// ── Digital sales (plan/51 DG5) ───────────────────────────────────────────────

export interface DigitalSalePage {
  items: AdminDigitalSale[];
  nextCursor: string | undefined;
}

export async function listDigitalSales(opts: {
  q: string;
  status: AccessStatus | 'all';
  cursor?: string;
}): Promise<DigitalSalePage> {
  const q = new URLSearchParams({ status: opts.status, limit: '25' });
  if (opts.q.trim()) q.set('q', opts.q.trim());
  if (opts.cursor) q.set('cursor', opts.cursor);
  const res = await adminApi<{ data: unknown; meta?: { nextCursor?: string | null } }>(
    `/digital/sales?${q.toString()}`,
    { raw: true },
  );
  const items = parsed(z.array(adminDigitalSaleSchema), res.data);
  return { items, nextCursor: res.meta?.nextCursor ?? undefined };
}

export async function getDigitalSale(accessId: string): Promise<AdminDigitalSaleDetail> {
  return parsed(
    adminDigitalSaleDetailSchema,
    await adminApi<unknown>(`/digital/sales/${accessId}`),
  );
}

export async function addDigitalDownloads(
  accessId: string,
  body: { expectedUpdatedAt: string; fileRootId: string | null; note: string },
): Promise<AdminDigitalSaleDetail> {
  return parsed(
    adminDigitalSaleDetailSchema,
    await adminApi<unknown>(`/digital/sales/${accessId}/downloads`, { method: 'POST', body }),
  );
}

export async function setDigitalSaleBlocked(
  accessId: string,
  blocked: boolean,
  body: { expectedUpdatedAt: string; note: string },
): Promise<AdminDigitalSaleDetail> {
  return parsed(
    adminDigitalSaleDetailSchema,
    await adminApi<unknown>(`/digital/sales/${accessId}/${blocked ? 'block' : 'unblock'}`, {
      method: 'POST',
      body,
    }),
  );
}
