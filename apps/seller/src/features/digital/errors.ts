import { DigitalApiError } from './api';

/** Codes with their own message; anything else is a general error (F2). */
const KNOWN = new Set([
  'DIGITAL_NOT_ALLOWED',
  'DIGITAL_OFFER_NOT_FOUND',
  'DIGITAL_WRONG_KIND',
  'DIGITAL_FILE_LIMIT',
  'DIGITAL_FILE_INVALID',
  'DIGITAL_FILE_NOT_FOUND',
  'DIGITAL_KEY_NOT_FOUND',
  'DIGITAL_KEY_NOT_FREE',
  'DIGITAL_KEYS_INVALID',
  'RATE_LIMITED',
]);

/** Message key (inside `offers.digital`) for an error: offline is not the same as a 500. */
export function digitalErrorKey(err: unknown): string {
  if (err instanceof DigitalApiError) {
    if (err.code === 'OFFLINE') return 'errors.offline';
    if (KNOWN.has(err.code)) return `errors.${err.code}`;
  }
  return 'errors.general';
}
