import { AdminApiError } from '@/features/admin-api/client';

const KEYS = {
  OFFLINE: 'offline',
  CONFLICT: 'changed',
  OWN_CASH: 'own',
  RATE_LIMITED: 'rateLimited',
  FORBIDDEN: 'forbidden',
} as const;

export type CashErrorKey = (typeof KEYS)[keyof typeof KEYS] | 'generic';

export function cashErrorKey(err: unknown): CashErrorKey {
  const code = err instanceof AdminApiError ? err.code : '';
  return Object.hasOwn(KEYS, code) ? KEYS[code as keyof typeof KEYS] : 'generic';
}
