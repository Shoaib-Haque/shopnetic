import { AdminApiError } from '@/features/admin-api/client';

const KEYS: Partial<Record<string, string>> = {
  OFFLINE: 'offline',
  CONFLICT: 'stale',
  ORDER_CHECK_DECIDED: 'decided',
  ORDER_NOT_FOUND: 'gone',
  VALIDATION_ERROR: 'invalid',
};

/** Message key under `fraud.errors`: offline is told apart from a server error. */
export function fraudErrorKey(err: unknown): string {
  if (!(err instanceof AdminApiError)) return 'failed';
  if (err.status === 403) return 'forbidden';
  return KEYS[err.code] ?? 'failed';
}
