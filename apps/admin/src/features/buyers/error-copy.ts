import { AdminApiError } from '@/features/admin-api/client';

const KEYS = {
  OFFLINE: 'offline',
  CONFLICT: 'changed',
  BUYER_STATUS_INVALID: 'changed',
  PAYMENT_PENDING: 'checking',
  BUYER_NOT_FOUND: 'notFound',
  BUYER_ANONYMIZE_BLOCKED: 'anonymizeBlocked',
  BUYER_CONFIRM_MISMATCH: 'confirmMismatch',
  RATE_LIMITED: 'rateLimited',
  FORBIDDEN: 'forbidden',
  VALIDATION_ERROR: 'validation',
  TAX_EXEMPT_UNTIL_PAST: 'untilPast',
} as const;

export type BuyerErrorKey = (typeof KEYS)[keyof typeof KEYS] | 'generic';

function isKnown(code: string): code is keyof typeof KEYS {
  return Object.hasOwn(KEYS, code);
}

export function buyerErrorKey(err: unknown): BuyerErrorKey {
  const code = err instanceof AdminApiError ? err.code : '';
  return isKnown(code) ? KEYS[code] : 'generic';
}

/** The buyer on screen is old: reload instead of trying again. */
export function isStale(key: BuyerErrorKey): boolean {
  return key === 'changed';
}
