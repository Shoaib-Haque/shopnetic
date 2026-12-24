import { z } from 'zod';
import {
  adminSellerAppealRowSchema,
  adminSellerHealthDetailSchema,
  adminSellerHealthListSchema,
  type AdminSellerAppealRow,
  type AdminSellerHealthDetail,
  type AdminSellerHealthList,
  type AdminSellerHealthSort,
  type AdminSellerHealthTab,
  type DecideSellerAppealRequest,
  type SellerAppealStatus,
  type SellerHealthCaseAction,
} from '@shopnetic/contracts';
import { adminApi, AdminApiError } from '@/features/admin-api/client';

function parsed<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AdminApiError('MALFORMED', 502);
  return result.data;
}

/** plan/53 SD-P10: "Seller health" list, one page. */
export async function listSellerHealth(opts: {
  tab: AdminSellerHealthTab;
  sort: AdminSellerHealthSort;
  q: string;
  cursor?: number;
}): Promise<AdminSellerHealthList> {
  const q = new URLSearchParams({ tab: opts.tab, sort: opts.sort, limit: '50' });
  if (opts.q.trim()) q.set('q', opts.q.trim());
  if (opts.cursor !== undefined) q.set('cursor', String(opts.cursor));
  return parsed(adminSellerHealthListSchema, await adminApi<unknown>(`/seller-health?${q}`));
}

export async function getSellerHealthDetail(sellerId: string): Promise<AdminSellerHealthDetail> {
  return parsed(
    adminSellerHealthDetailSchema,
    await adminApi<unknown>(`/seller-health/sellers/${encodeURIComponent(sellerId)}`),
  );
}

export async function sellerHealthCaseAction(
  caseId: string,
  body: SellerHealthCaseAction,
): Promise<AdminSellerHealthDetail> {
  return parsed(
    adminSellerHealthDetailSchema,
    await adminApi<unknown>(`/seller-health/cases/${encodeURIComponent(caseId)}/actions`, {
      method: 'POST',
      body,
    }),
  );
}

export interface SellerAppealPage {
  items: AdminSellerAppealRow[];
  nextCursor: string | undefined;
}

export async function listSellerAppeals(opts: {
  status: SellerAppealStatus;
  cursor?: string;
}): Promise<SellerAppealPage> {
  const q = new URLSearchParams({ status: opts.status, limit: '30' });
  if (opts.cursor) q.set('cursor', opts.cursor);
  const res = await adminApi<{ data: unknown; meta?: { nextCursor?: string | null } }>(
    `/seller-appeals?${q}`,
    { raw: true },
  );
  return {
    items: parsed(z.array(adminSellerAppealRowSchema), res.data),
    nextCursor: res.meta?.nextCursor ?? undefined,
  };
}

export async function decideSellerAppeal(
  appealId: string,
  body: DecideSellerAppealRequest,
): Promise<AdminSellerAppealRow> {
  return parsed(
    adminSellerAppealRowSchema,
    await adminApi<unknown>(`/seller-appeals/${encodeURIComponent(appealId)}/decide`, {
      method: 'POST',
      body,
    }),
  );
}

export async function sellerAppealFileUrl(appealId: string, index: number): Promise<string> {
  const res = parsed(
    z.object({ viewUrl: z.string() }),
    await adminApi<unknown>(`/seller-appeals/${encodeURIComponent(appealId)}/files/${index}`),
  );
  return res.viewUrl;
}

const KNOWN = new Set(['CONFLICT', 'SELLER_HEALTH_CASE_STATE', 'RATE_LIMITED']);

/** Message key inside `sellers.healthPage`: offline is told apart from a server error. */
export function sellerHealthErrorKey(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'OFFLINE') return 'errors.offline';
    if (err.status === 403) return 'errors.forbidden';
    if (KNOWN.has(err.code)) return `errors.${err.code}`;
  }
  return 'errors.general';
}
