import { z } from 'zod';
import {
  sellerAppealUploadUrlResponseSchema,
  sellerHealthEnvelopeSchema,
  sellerHealthStandingEnvelopeSchema,
  type CreateSellerAppealRequest,
  type SellerHealth,
  type SellerHealthStanding,
} from '@shopnetic/contracts';

export type HealthLoadError = 'offline' | 'server';

/** Reload through the BFF (plan/53 SD0). */
export async function fetchSellerHealth(): Promise<SellerHealth> {
  const res = await fetch('/api/seller/health', { cache: 'no-store' });
  if (!res.ok) throw new Error(`health ${res.status}`);
  const env = sellerHealthEnvelopeSchema.safeParse(await res.json());
  if (!env.success) throw new Error('health shape');
  return env.data.data;
}

export function healthErrorOf(err: unknown): HealthLoadError {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';
  if (err instanceof TypeError) return 'offline';
  return 'server';
}

export class HealthApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
    this.name = 'HealthApiError';
  }
}

async function failOf(res: Response): Promise<HealthApiError> {
  const body: unknown = await res.json().catch(() => null);
  const env = z.object({ error: z.object({ code: z.string() }) }).safeParse(body);
  return new HealthApiError(env.success ? env.data.error.code : 'UNKNOWN', res.status);
}

async function standingOf(res: Response): Promise<SellerHealthStanding> {
  if (!res.ok) throw await failOf(res);
  const env = sellerHealthStandingEnvelopeSchema.safeParse(await res.json());
  if (!env.success) throw new HealthApiError('SHAPE', 500);
  return env.data.data;
}

/** plan/53 SD1: open case and appeal. */
export async function fetchSellerStanding(): Promise<SellerHealthStanding> {
  return standingOf(await fetch('/api/seller/health/standing', { cache: 'no-store' }));
}

/** Sends one file to private storage; returns its key for the appeal. */
export async function uploadAppealFile(file: File): Promise<string> {
  const res = await fetch('/api/seller/health/appeals/upload-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ fileName: file.name, contentType: file.type }),
  });
  if (!res.ok) throw await failOf(res);
  const env = z.object({ data: sellerAppealUploadUrlResponseSchema }).safeParse(await res.json());
  if (!env.success) throw new HealthApiError('SHAPE', 500);
  const put = await fetch(env.data.data.uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': file.type },
    body: file,
  });
  if (!put.ok) throw new HealthApiError('UPLOAD_FAILED', put.status);
  return env.data.data.fileKey;
}

export async function sendSellerAppeal(
  body: CreateSellerAppealRequest,
): Promise<SellerHealthStanding> {
  return standingOf(
    await fetch('/api/seller/health/appeals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}
