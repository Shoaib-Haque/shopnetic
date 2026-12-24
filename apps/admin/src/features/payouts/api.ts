import {
  payoutRunDetailSchema,
  payoutRunListResponseSchema,
  payoutsOverviewSchema,
  sellerPayoutListResponseSchema,
  sellerPayoutSummarySchema,
  sellerStatementSchema,
  statementDownloadSchema,
  type PayoutHoldInput,
  type PayoutOutsideInput,
  type PayoutPauseInput,
  type PayoutReserveInput,
  type PayoutRunDetail,
  type PayoutsOverview,
  type SellerPayoutSummary,
  type SellerStatement,
  type StatementFormat,
} from '@shopnetic/contracts';
import { z } from 'zod';
import { AdminApiError, adminApi } from '@/features/admin-api/client';

const BASE = '/payments/payouts';

function parsed<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  raw: unknown,
): T {
  const res = schema.safeParse(raw);
  if (!res.success || res.data === undefined) throw new AdminApiError('INVALID_RESPONSE', 0);
  return res.data;
}

export async function getPayoutsOverview(): Promise<PayoutsOverview> {
  return parsed(payoutsOverviewSchema, await adminApi<unknown>(`${BASE}/overview`));
}

export async function listPayoutRuns(cursor?: string) {
  const qs = new URLSearchParams();
  if (cursor) qs.set('cursor', cursor);
  const raw = await adminApi<unknown>(`${BASE}/runs?${qs.toString()}`, { raw: true });
  return parsed(payoutRunListResponseSchema, raw);
}

export async function getPayoutRun(week: string): Promise<PayoutRunDetail> {
  return parsed(
    payoutRunDetailSchema,
    await adminApi<unknown>(`${BASE}/runs/${encodeURIComponent(week)}`),
  );
}

export async function retryPayoutRun(week: string): Promise<{ open: number }> {
  const raw = await adminApi<{ open?: unknown }>(`${BASE}/runs/${encodeURIComponent(week)}/retry`, {
    method: 'POST',
  });
  return { open: typeof raw?.open === 'number' ? raw.open : 0 };
}

export interface PayoutListFilters {
  sellerId?: string | undefined;
  status?: string | undefined;
  method?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
}

export async function listSellerPayouts(filters: PayoutListFilters, cursor?: string) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) qs.set(k, v);
  if (cursor) qs.set('cursor', cursor);
  const raw = await adminApi<unknown>(`${BASE}/list?${qs.toString()}`, { raw: true });
  return parsed(sellerPayoutListResponseSchema, raw);
}

export async function setPayoutsPaused(
  paused: boolean,
  body: PayoutPauseInput,
): Promise<PayoutsOverview> {
  return parsed(
    payoutsOverviewSchema,
    await adminApi<unknown>(`${BASE}/${paused ? 'pause' : 'resume'}`, { method: 'POST', body }),
  );
}

const sellerPath = (id: string) => `${BASE}/sellers/${encodeURIComponent(id)}`;

export async function getSellerPayouts(sellerId: string): Promise<SellerPayoutSummary> {
  return parsed(sellerPayoutSummarySchema, await adminApi<unknown>(sellerPath(sellerId)));
}

export async function setSellerHold(
  sellerId: string,
  hold: boolean,
  body: PayoutHoldInput,
): Promise<SellerPayoutSummary> {
  return parsed(
    sellerPayoutSummarySchema,
    await adminApi<unknown>(`${sellerPath(sellerId)}/${hold ? 'hold' : 'release-hold'}`, {
      method: 'POST',
      body,
    }),
  );
}

/** plan/53 SD-P11: let the weekly run pay a suspended seller, or take that back. */
export async function setSellerPayWhileSuspended(
  sellerId: string,
  on: boolean,
  body: PayoutHoldInput,
): Promise<SellerPayoutSummary> {
  return parsed(
    sellerPayoutSummarySchema,
    await adminApi<unknown>(
      `${sellerPath(sellerId)}/${on ? 'pay-while-suspended' : 'stop-pay-while-suspended'}`,
      { method: 'POST', body },
    ),
  );
}

export async function setSellerReserve(
  sellerId: string,
  body: PayoutReserveInput,
): Promise<SellerPayoutSummary> {
  return parsed(
    sellerPayoutSummarySchema,
    await adminApi<unknown>(`${sellerPath(sellerId)}/reserve`, { method: 'PUT', body }),
  );
}

export async function recordOutsidePayment(
  sellerId: string,
  body: PayoutOutsideInput,
): Promise<SellerPayoutSummary> {
  return parsed(
    sellerPayoutSummarySchema,
    await adminApi<unknown>(`${sellerPath(sellerId)}/outside`, { method: 'POST', body }),
  );
}

export type PayoutErrorKind =
  | 'offline'
  | 'forbidden'
  | 'conflict'
  | 'amountTooHigh'
  | 'nothingToRetry'
  | 'failed';

/** One place that turns an API failure into the message to show (plan/45 E2, E3). */
export function payoutErrorKind(err: unknown): PayoutErrorKind {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
  if (err instanceof AdminApiError) {
    if (err.code === 'OFFLINE') return 'offline';
    if (err.status === 403) return 'forbidden';
    if (err.code === 'PAYOUT_AMOUNT_TOO_HIGH') return 'amountTooHigh';
    if (err.code === 'PAYOUT_NOTHING_TO_RETRY') return 'nothingToRetry';
    if (err.status === 409) return 'conflict';
  }
  return 'failed';
}

/** "12.50" → 1250; `null` for anything that is not a positive amount with up to 2 decimals. */
export function parseAmountMinor(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [whole = '0', frac = ''] = t.split('.');
  const minor = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  return minor > 0 ? minor : null;
}

/** The seller's monthly statements, newest first (plan/45 PO-T32). */
export async function listSellerStatements(sellerId: string): Promise<SellerStatement[]> {
  return parsed(
    z.array(sellerStatementSchema),
    await adminApi<unknown>(`${sellerPath(sellerId)}/statements`),
  );
}

/** Short-lived link to the statement file; open it right away. */
export async function sellerStatementLink(
  sellerId: string,
  id: string,
  format: StatementFormat,
): Promise<string> {
  const res = parsed(
    statementDownloadSchema,
    await adminApi<unknown>(
      `${sellerPath(sellerId)}/statements/${encodeURIComponent(id)}/download?format=${format}`,
    ),
  );
  return res.url;
}
