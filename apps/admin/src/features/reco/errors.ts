import { AdminApiError } from '@/features/admin-api/client';

const KEYS: Partial<Record<string, string>> = {
  OFFLINE: 'offline',
  CONFLICT: 'stale',
  RECO_ALREADY_HIDDEN: 'alreadyHidden',
  NOT_FOUND: 'gone',
  FORBIDDEN: 'forbidden',
};

/** Message key under `suggestions.errors`: offline is told apart from a server error. */
export function recoErrorKey(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.status === 403) return 'forbidden';
    return KEYS[err.code] ?? 'failed';
  }
  return 'failed';
}
