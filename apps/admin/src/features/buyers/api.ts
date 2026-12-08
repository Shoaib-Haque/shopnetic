import { z } from 'zod';
import {
  adminBuyerDetailSchema,
  adminBuyerListResponseSchema,
  type AdminBuyerActionInput,
  type AdminBuyerAnonymizeInput,
  type AdminBuyerDetail,
  type AdminBuyerPage,
  type AdminBuyerTaxExemptInput,
  type AdminBuyerTaxExemptRemove,
  type BuyerStatus,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** A body that is not what the contract says is an error, never shown. */
function checked<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchBuyers(filter: {
  q: string;
  status: BuyerStatus | null;
  cursor?: string;
}): Promise<AdminBuyerPage> {
  const search = new URLSearchParams();
  if (filter.q) search.set('q', filter.q);
  if (filter.status) search.set('status', filter.status);
  if (filter.cursor) search.set('cursor', filter.cursor);
  const { data, meta } = checked(
    adminBuyerListResponseSchema,
    await adminApi<unknown>(`/buyers?${search}`, { raw: true }),
  );
  return { data, nextCursor: meta.nextCursor };
}

export async function fetchBuyer(id: string): Promise<AdminBuyerDetail> {
  return checked(adminBuyerDetailSchema, await adminApi<unknown>(`/buyers/${id}`));
}

/** plan/43 BM1: suspend, reinstate, ban or lift a ban. */
export async function actOnBuyer(
  id: string,
  body: AdminBuyerActionInput,
): Promise<AdminBuyerDetail> {
  return checked(
    adminBuyerDetailSchema,
    await adminApi<unknown>(`/buyers/${id}/status`, { method: 'POST', body }),
  );
}

/** plan/43 BM3: GDPR anonymize (Super Admin). Cannot be undone. */
export async function anonymizeBuyer(
  id: string,
  body: AdminBuyerAnonymizeInput,
): Promise<AdminBuyerDetail> {
  return checked(
    adminBuyerDetailSchema,
    await adminApi<unknown>(`/buyers/${id}/anonymize`, { method: 'POST', body }),
  );
}

/** plan/33 TX-T18: mark the buyer tax exempt, or change the reason or end date (`buyer:tax`). */
export async function setTaxExempt(
  id: string,
  body: AdminBuyerTaxExemptInput,
): Promise<AdminBuyerDetail> {
  return checked(
    adminBuyerDetailSchema,
    await adminApi<unknown>(`/buyers/${id}/tax-exempt`, { method: 'POST', body }),
  );
}

/** plan/33 TX-T18: end the tax exemption now. */
export async function removeTaxExempt(
  id: string,
  body: AdminBuyerTaxExemptRemove,
): Promise<AdminBuyerDetail> {
  return checked(
    adminBuyerDetailSchema,
    await adminApi<unknown>(`/buyers/${id}/tax-exempt/remove`, { method: 'POST', body }),
  );
}
