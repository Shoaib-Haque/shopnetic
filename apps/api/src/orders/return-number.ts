import { randomBytes } from 'node:crypto';

const CROCKFORD_BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Generates a return number in format `RT-YYMMDD-XXXXXX` (plan/47 RT-T1).
 * Uses Crockford Base32 characters for clarity and readability.
 */
export function generateReturnNumber(date: Date = new Date()): string {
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

  return `RT-${dateSegment}-${randomSegment}`;
}
