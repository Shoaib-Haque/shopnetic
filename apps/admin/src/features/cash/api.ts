import { z } from 'zod';
import {
  adminCashHandinSchema,
  cashHandinListResponseSchema,
  cashHolderSchema,
  cashSummarySchema,
  codBlockSchema,
  type AdminCashHandin,
  type CashHandinRequest,
  type CashHolder,
  type CashSummary,
  type ClearCodBlockRequest,
  type CodBlock,
} from '@shopnetic/contracts';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

/** A body that is not what the contract says is an error, never shown. */
function checked<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminApiError('INTERNAL', 200);
  return parsed.data;
}

export async function fetchHolders(): Promise<CashHolder[]> {
  return checked(z.array(cashHolderSchema), await adminApi<unknown>('/cash/holders'));
}

export async function fetchHolder(staffAccountId: string): Promise<CashSummary> {
  return checked(cashSummarySchema, await adminApi<unknown>(`/cash/holders/${staffAccountId}`));
}

export async function fetchHandins(
  cursor?: string,
): Promise<{ data: AdminCashHandin[]; nextCursor: string | null }> {
  const query = cursor ? `?${new URLSearchParams({ cursor })}` : '';
  const { data, meta } = checked(
    cashHandinListResponseSchema,
    await adminApi<unknown>(`/cash/handins${query}`, { raw: true }),
  );
  return { data, nextCursor: meta.nextCursor };
}

export async function receiveCash(body: CashHandinRequest): Promise<AdminCashHandin> {
  return checked(
    adminCashHandinSchema,
    await adminApi<unknown>('/cash/handins', { method: 'POST', body }),
  );
}

export async function fetchBlocks(): Promise<CodBlock[]> {
  return checked(z.array(codBlockSchema), await adminApi<unknown>('/cod-blocks'));
}

export async function clearBlock(accountId: string, body: ClearCodBlockRequest): Promise<void> {
  await adminApi<unknown>(`/cod-blocks/${accountId}/clear`, { method: 'POST', body });
}

/** `crypto.randomUUID` is missing on plain http, where the staff use it inside the office. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = ((b[6] ?? 0) & 0x0f) | 0x40;
  b[8] = ((b[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
