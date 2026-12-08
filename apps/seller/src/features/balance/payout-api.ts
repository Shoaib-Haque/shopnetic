import {
  sellerOwnPayoutListResponseSchema,
  sellerPayoutOverviewSchema,
  sellerPayoutTermsViewSchema,
  sellerStatementSchema,
  statementDownloadSchema,
  type SellerOwnPayout,
  type SellerStatement,
  type StatementFormat,
  type SellerPayoutOverview,
  type SellerPayoutTermsView,
} from '@shopnetic/contracts';
import { z } from 'zod';

/** offline: no network; outdated: terms changed (409); failed: anything else. */
export type PayoutLoadError = 'offline' | 'outdated' | 'failed';

export class PayoutApiError extends Error {
  constructor(readonly kind: PayoutLoadError) {
    super(kind);
  }
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine;
}

async function call<T>(path: string, schema: z.ZodType<T>, init?: RequestInit): Promise<T> {
  if (isOffline()) throw new PayoutApiError('offline');
  let res: Response;
  try {
    res = await fetch(`/api/seller/payouts/${path}`, { cache: 'no-store', ...init });
  } catch {
    throw new PayoutApiError(isOffline() ? 'offline' : 'failed');
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      body && typeof body === 'object' && 'error' in body
        ? (body as { error?: { code?: unknown } }).error?.code
        : undefined;
    throw new PayoutApiError(code === 'PAYOUT_TERMS_OUTDATED' ? 'outdated' : 'failed');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new PayoutApiError('failed');
  return parsed.data;
}

export function payoutErrorOf(err: unknown): PayoutLoadError {
  return err instanceof PayoutApiError ? err.kind : isOffline() ? 'offline' : 'failed';
}

const sellerPayoutOverviewEnvelope = z.object({ data: sellerPayoutOverviewSchema });
const termsEnvelope = z.object({ data: sellerPayoutTermsViewSchema });

export async function getPayoutOverview(): Promise<SellerPayoutOverview> {
  const res = await call('overview', sellerPayoutOverviewEnvelope);
  return res.data;
}

export async function listOwnPayouts(
  cursor?: string,
): Promise<{ items: SellerOwnPayout[]; nextCursor: string | null }> {
  const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const res = await call(`list${qs}`, sellerOwnPayoutListResponseSchema);
  return { items: res.data, nextCursor: res.meta.nextCursor };
}

export async function getPayoutTerms(): Promise<SellerPayoutTermsView> {
  return (await call('terms', termsEnvelope)).data;
}

export async function acceptPayoutTerms(version: number): Promise<SellerPayoutTermsView> {
  const res = await call('terms/accept', termsEnvelope, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version }),
  });
  return res.data;
}

const statementsEnvelope = z.object({ data: z.array(sellerStatementSchema) });
const downloadEnvelope = z.object({ data: statementDownloadSchema });

/** Monthly statements, newest first (plan/45 PO-T32). */
export async function listStatements(): Promise<SellerStatement[]> {
  return (await call('statements', statementsEnvelope)).data;
}

/** A short-lived link to the file; open it right away. */
export async function statementLink(id: string, format: StatementFormat): Promise<string> {
  const res = await call(
    `statements/${encodeURIComponent(id)}/download?format=${format}`,
    downloadEnvelope,
  );
  return res.data.url;
}
