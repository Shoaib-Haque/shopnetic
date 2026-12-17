import { AdminApiError } from '@/features/admin-api/client';

const KEYS = {
  OFFLINE: 'offline',
  CONFLICT: 'changed',
  INVALID_TRANSITION: 'changed',
  PAYMENT_PENDING: 'checking',
  BOX_RETURN_NOT_READY: 'boxReturn',
  ORDER_NOT_FOUND: 'notFound',
  RATE_LIMITED: 'rateLimited',
  FORBIDDEN: 'forbidden',
} as const;

export type OrderErrorKey = (typeof KEYS)[keyof typeof KEYS] | 'generic';

export function orderErrorKey(err: unknown): OrderErrorKey {
  const code = err instanceof AdminApiError ? err.code : '';
  return Object.hasOwn(KEYS, code) ? KEYS[code as keyof typeof KEYS] : 'generic';
}

/** The parcel on screen is old: reload instead of trying again. */
export function isStale(key: OrderErrorKey): boolean {
  return key === 'changed' || key === 'checking';
}
