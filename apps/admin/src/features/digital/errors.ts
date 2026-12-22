import { AdminApiError } from '@/features/admin-api/client';

const KNOWN = new Set([
  'CONFLICT',
  'FORBIDDEN',
  'DIGITAL_OFFER_NOT_FOUND',
  'DIGITAL_FILE_NOT_FOUND',
  'DIGITAL_FILE_NOT_CLEAN',
  'DIGITAL_REVIEW_NOT_READY',
  'PRODUCT_KIND_LOCKED',
  'RATE_LIMITED',
]);

/** Message key inside `catalog.digital`: offline is told apart from a server error. */
export function digitalErrorKey(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.code === 'OFFLINE') return 'errors.offline';
    if (err.status === 403) return 'errors.FORBIDDEN';
    if (KNOWN.has(err.code)) return `errors.${err.code}`;
  }
  return 'errors.general';
}
