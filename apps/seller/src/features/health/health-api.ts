import { sellerHealthEnvelopeSchema, type SellerHealth } from '@shopnetic/contracts';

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
