import { randomBytes } from 'node:crypto';

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Generates an order number in format `SN-YYMMDD-XXXXXX`.
 * Uses Crockford Base32 characters for clarity and readability.
 */
export function generateOrderNumber(date: Date = new Date()): string {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const dateSegment = `${yy}${mm}${dd}`;

  const bytes = randomBytes(6);
  let randomSegment = '';
  for (let i = 0; i < 6; i++) {
    const byte = bytes[i] ?? 0;
    randomSegment += CROCKFORD_BASE32[byte % 32];
  }

  return `SN-${dateSegment}-${randomSegment}`;
}
