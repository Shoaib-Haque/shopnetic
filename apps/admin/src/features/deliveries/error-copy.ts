import { AdminApiError } from '@/features/admin-api/client';

const KEYS = {
  OFFLINE: 'offline',
  PARCEL_TAKEN: 'taken',
  PARCEL_NOT_FOUND: 'gone',
  CONFLICT: 'gone',
  INVALID_TRANSITION: 'gone',
  PAYMENT_PENDING: 'checking',
  CODE_INVALID: 'wrongCode',
  CODE_LOCKED: 'codeLocked',
  BOX_RETURN_NOT_READY: 'boxReturn',
  ATTEMPT_TOO_SOON: 'tooSoon',
  VALIDATION_ERROR: 'wrongCode',
  RATE_LIMITED: 'rateLimited',
  FORBIDDEN: 'forbidden',
} as const;

export type DeliveryErrorKey = (typeof KEYS)[keyof typeof KEYS] | 'wrongDeliveryCode' | 'generic';

export function errorCode(err: unknown): string {
  return err instanceof AdminApiError ? err.code : 'UNKNOWN';
}

export function deliveryErrorKey(err: unknown): DeliveryErrorKey {
  const code = errorCode(err);
  return Object.hasOwn(KEYS, code) ? KEYS[code as keyof typeof KEYS] : 'generic';
}

/** Cancelled, taken by someone else, or already done: the row on screen is old. */
export function isGone(err: unknown): boolean {
  return ['PARCEL_TAKEN', 'PARCEL_NOT_FOUND', 'CONFLICT', 'INVALID_TRANSITION'].includes(
    errorCode(err),
  );
}
